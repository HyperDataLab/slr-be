import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { hideOtherReviewerStatuses, hideOtherVotes, isBlindViewer } from '../src/modules/study-selection/study-selection.blind.js';

const run = randomUUID().slice(0, 8);
const users = {
  owner: `ac-owner-${run}`,
  reviewer: `ac-reviewer-${run}`,
  invitee: `ac-invitee-${run}`,
  outsider: `ac-outsider-${run}`,
  admin: `ac-admin-${run}`,
};

describe('double-blind helpers', () => {
  const paper = {
    decisions: [{ reviewerId: 'a', decision: 0 }, { reviewerId: 'b', decision: 1 }],
    assignedReviewers: [{ reviewerId: 'a', decision: 'Include' }, { reviewerId: 'b', decision: 'Exclude', reviewerName: 'B' }],
  };

  it('keeps only the viewer\'s own vote, wherever the paper shows votes', () => {
    const seen = hideOtherVotes(paper, 'a');

    expect(seen.decisions).toEqual([{ reviewerId: 'a', decision: 0 }]);
    expect(seen.assignedReviewers).toEqual([
      { reviewerId: 'a', decision: 'Include' },
      { reviewerId: 'b', reviewerName: 'B' },
    ]);
    expect(paper.decisions).toHaveLength(2);
  });

  it('leaves papers without votes alone', () => {
    const bare: { title: string; decisions?: undefined } = { title: 'x' };
    expect(hideOtherVotes(bare, 'a')).toEqual({ title: 'x' });
  });

  it('empties the other reviewers\' status rows but not the viewer\'s', () => {
    expect(hideOtherReviewerStatuses([
      { reviewerId: 'a', decision: { decision: 0 } },
      { reviewerId: 'b', decision: { decision: 1 } },
    ], 'a')).toEqual([
      { reviewerId: 'a', decision: { decision: 0 } },
      { reviewerId: 'b', decision: null },
    ]);
  });

  it('applies only to reviewers', () => {
    expect(['REVIEWER', 'OWNER', 'LECTURER', undefined].map(isBlindViewer)).toEqual([true, false, false, false]);
  });
});

describe('access control', () => {
  const projectId = `test-access-${run}`;
  let app: Parameters<typeof request>[0];
  let db: typeof import('../src/config/firebase.js').db;
  const as = (uid: string) => ({ Authorization: `Bearer dev-${uid}` });

  const invite = async (id: string, overrides: Record<string, unknown> = {}) => {
    await db.collection('invitations').doc(id).set({
      id, projectId, invitedUserId: users.invitee, invitedUserFullName: 'Invitee', invitedUserEmail: 'invitee@test.local',
      status: 1, role: 'REVIEWER', expiredAt: new Date(Date.now() + 60_000).toISOString(), ...overrides,
    });
    return id;
  };

  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_AUTH_ENABLED', 'true');
    vi.stubEnv('DEV_AUTH_EXTRA_USERS_JSON', JSON.stringify(Object.entries(users).map(([name, uid]) => ({
      uid, email: `${name}@test.local`, globalRole: name === 'admin' ? 'ADMIN' : 'USER',
    }))));
    ({ db } = await import('../src/config/firebase.js'));
    const { createApp } = await import('../src/app.js');
    app = createApp();

    const projectRef = db.collection('projects').doc(projectId);
    await projectRef.set({ id: projectId, ownerId: users.owner, memberUserIds: [users.owner, users.reviewer] });
    await projectRef.collection('members').doc(users.owner).set({ role: 'OWNER' });
    await projectRef.collection('members').doc(users.reviewer).set({ role: 'REVIEWER' });
    await db.collection('users').doc(users.owner).set({ email: 'owner@test.local', displayName: 'Owner' });
    await db.collection('users').doc(users.reviewer).set({ email: 'reviewer@test.local', displayName: 'Reviewer' });
  }, 120_000);

  afterAll(async () => {
    await Promise.all((await db.collection('papers').where('projectId', '==', projectId).get()).docs.map((paper) => db.recursiveDelete(paper.ref)));
    await db.recursiveDelete(db.collection('projects').doc(projectId));
    const invitations = await db.collection('invitations').where('projectId', '==', projectId).get();
    await Promise.all([
      ...invitations.docs.map((doc) => doc.ref.delete()),
      ...Object.values(users).map((uid) => db.collection('users').doc(uid).delete()),
    ]);
  });

  describe('invitations', () => {
    it('shows an invitation only to the invited user and the project owner', async () => {
      const id = await invite(`inv-view-${run}`);

      expect((await request(app).get(`/api/invitations/${id}`).set(as(users.outsider))).status).toBe(403);
      expect((await request(app).get(`/api/invitations/${id}`).set(as(users.reviewer))).status).toBe(403);
      expect((await request(app).get(`/api/invitations/${id}`).set(as(users.invitee))).status).toBe(200);
      expect((await request(app).get(`/api/invitations/${id}`).set(as(users.owner))).status).toBe(200);
    });

    it('lets only the project owner list a project\'s invitations', async () => {
      expect((await request(app).get(`/api/invitations/${projectId}/from`).set(as(users.reviewer))).status).toBe(403);
      expect((await request(app).get(`/api/invitations/${projectId}/from`).set(as(users.owner))).status).toBe(200);
    });

    it('lets only the invited user accept, once, and only while pending and valid', async () => {
      const id = await invite(`inv-accept-${run}`);

      expect((await request(app).post(`/api/invitations/${id}/accept`).set(as(users.outsider))).status).toBe(403);
      expect((await db.collection('projects').doc(projectId).collection('members').doc(users.invitee).get()).exists).toBe(false);

      expect((await request(app).post(`/api/invitations/${id}/accept`).set(as(users.invitee))).status).toBe(200);
      expect((await db.collection('projects').doc(projectId).collection('members').doc(users.invitee).get()).data()?.role).toBe('REVIEWER');

      const again = await request(app).post(`/api/invitations/${id}/accept`).set(as(users.invitee));
      expect([again.status, again.body.error.code]).toEqual([409, 'INVITATION_NOT_PENDING']);

      const expired = await invite(`inv-expired-${run}`, { expiredAt: new Date(Date.now() - 1000).toISOString() });
      const late = await request(app).post(`/api/invitations/${expired}/accept`).set(as(users.invitee));
      expect([late.status, late.body.error.code]).toEqual([409, 'INVITATION_EXPIRED']);
    });

    it('lets only the invited user reject', async () => {
      const id = await invite(`inv-reject-${run}`);

      expect((await request(app).post(`/api/invitations/${id}/reject`).set(as(users.outsider)).send({})).status).toBe(403);
      expect((await request(app).post(`/api/invitations/${id}/reject`).set(as(users.invitee)).send({ responseMessage: 'No' })).status).toBe(200);
      expect((await db.collection('invitations').doc(id).get()).data()?.status).toBe(3);
    });

    it('lets only the project owner cancel, and only a pending invitation', async () => {
      const id = await invite(`inv-cancel-${run}`);

      expect((await request(app).delete(`/api/invitations/${id}`).set(as(users.reviewer))).status).toBe(403);
      expect((await request(app).delete(`/api/invitations/${id}`).set(as(users.owner))).status).toBe(200);
      const again = await request(app).delete(`/api/invitations/${id}`).set(as(users.owner));
      expect([again.status, again.body.error.code]).toEqual([409, 'INVITATION_NOT_PENDING']);
    });
  });

  describe('audit logs', () => {
    it('shows every log to global admins only, and never makes one up', async () => {
      expect((await request(app).get('/api/auditlog/admin').set(as(users.reviewer))).status).toBe(403);

      const response = await request(app).get('/api/auditlog/admin').set(as(users.admin));
      expect(response.status).toBe(200);
      expect(response.body.data.items.map((log: { id: string }) => log.id)).not.toContain('log_seed_1');
    });

    it('shows a project\'s logs to its owner only', async () => {
      expect((await request(app).get(`/api/auditlog/project-leader/${projectId}`).set(as(users.reviewer))).status).toBe(403);
      expect((await request(app).get(`/api/auditlog/project-leader/${projectId}`).set(as(users.outsider))).status).toBe(403);
      expect((await request(app).get(`/api/auditlog/project-leader/${projectId}`).set(as(users.owner))).status).toBe(200);
    });
  });

  describe('users', () => {
    it('lets only global admins list, export and deactivate accounts', async () => {
      for (const [method, path] of [['get', '/api/users'], ['get', '/api/users/export/excel'], ['patch', `/api/users/${users.owner}/status`]] as const) {
        expect((await request(app)[method](path).set(as(users.reviewer))).status).toBe(403);
      }
      expect((await request(app).get('/api/users').set(as(users.admin))).status).toBe(200);
    });

    it('lets a user edit only their own profile, and an admin anyone\'s', async () => {
      const body = { fullName: 'Renamed' };

      expect((await request(app).put(`/api/users/${users.owner}/profile`).set(as(users.reviewer)).send(body)).status).toBe(403);
      expect((await request(app).put(`/api/users/${users.reviewer}/profile`).set(as(users.reviewer)).send(body)).status).toBe(200);
      expect((await request(app).put(`/api/users/${users.reviewer}/profile`).set(as(users.admin)).send(body)).status).toBe(200);
    });
  });

  describe('governance records', () => {
    it('reads for members, writes for the owner, and nothing for outsiders', async () => {
      const path = '/api/core-govern/review-needs';

      expect((await request(app).get(`${path}/project/${projectId}`).set(as(users.outsider))).status).toBe(403);
      expect((await request(app).get(`${path}/project/${projectId}`).set(as(users.reviewer))).status).toBe(200);
      expect((await request(app).post(path).set(as(users.reviewer)).send({ projectId, description: 'd', justification: 'j' })).status).toBe(403);
      expect((await request(app).post(path).set(as(users.owner)).send({ description: 'd' })).status).toBe(400);

      const created = await request(app).post(path).set(as(users.owner)).send({ projectId, description: 'd', justification: 'j' });
      expect(created.status).toBeLessThan(300);
      const needId = created.body.data.needId;

      expect((await request(app).delete(`${path}/${needId}`).set(as(users.reviewer))).status).toBe(403);
      expect((await request(app).delete(`${path}/missing-${run}`).set(as(users.owner))).status).toBe(404);
      expect((await request(app).delete(`${path}/${needId}`).set(as(users.owner))).status).toBe(200);

      expect((await db.collection('reviewNeeds').doc(needId).get()).exists).toBe(false);
      expect((await db.collection('projects').doc(projectId).collection('reviewNeeds').doc(needId).get()).exists).toBe(false);
    });
  });

  describe('study selection', () => {
    it('lets only the owner run the phase and settle conflicts', async () => {
      const process = `sp_${projectId}`;

      expect((await request(app).post(`/api/study-selection/${process}/start`).set(as(users.reviewer))).status).toBe(403);
      expect((await request(app).post(`/api/study-selection/${process}/complete`).set(as(users.reviewer))).status).toBe(403);
      expect((await request(app).get(`/api/study-selection/${process}/conflicts`).set(as(users.reviewer))).status).toBe(403);
      expect((await request(app).post(`/api/study-selection/${process}/papers/p1/resolve`).set(as(users.reviewer)).send({})).status).toBe(403);
      expect((await request(app).post(`/api/study-selection/${process}/exclusion-reasons`).set(as(users.reviewer)).send({})).status).toBe(403);
    });

    it('keeps outsiders out and lets members read', async () => {
      const process = `sp_${projectId}`;

      expect((await request(app).get(`/api/study-selection/${process}/statistics`).set(as(users.outsider))).status).toBe(403);
      expect((await request(app).post(`/api/study-selection/${process}/papers/p1/decision`).set(as(users.outsider)).send({})).status).toBe(403);
      expect((await request(app).get(`/api/study-selection/${process}/statistics`).set(as(users.reviewer))).status).toBe(200);
    });
  });

  describe('exclusion reason library', () => {
    it('is read by anyone signed in and changed by global admins only', async () => {
      expect((await request(app).get('/api/exclusion-reason-libraries').set(as(users.reviewer))).status).toBe(200);

      expect((await request(app).post('/api/exclusion-reason-libraries/bulk').set(as(users.owner)).send([{ code: 99, name: 'x' }])).status).toBe(403);
      expect((await request(app).patch('/api/exclusion-reason-libraries/any/toggle-active').set(as(users.owner))).status).toBe(403);
      expect((await request(app).delete('/api/exclusion-reason-libraries/any').set(as(users.owner))).status).toBe(403);
      expect((await request(app).delete(`/api/exclusion-reason-libraries/missing-${run}`).set(as(users.admin))).status).toBe(404);
    });
  });

  describe('review checklists', () => {
    const checklistId = `checklist-${run}`;

    beforeAll(async () => {
      await db.collection('reviewChecklists').doc(checklistId).set({ id: checklistId, reviewId: projectId, items: [] });
    });

    afterAll(async () => {
      await db.collection('reviewChecklists').doc(checklistId).delete();
    });

    it('is read by members and filled in by the owner and lecturers', async () => {
      const item = `/api/checklist/${checklistId}/items/any`;

      expect((await request(app).get(`/api/checklist/${checklistId}/completion`).set(as(users.outsider))).status).toBe(403);
      expect((await request(app).get(`/api/checklist/${checklistId}/completion`).set(as(users.reviewer))).status).toBe(200);
      expect((await request(app).put(item).set(as(users.reviewer)).send({})).status).toBe(403);
      expect((await request(app).patch(`${item}/status`).set(as(users.reviewer)).send({})).status).toBe(403);
      expect((await request(app).get(`/api/checklist/missing-${run}`).set(as(users.owner))).status).toBe(404);
    });

    it('is listed to members and cloned from a template by the owner and lecturers', async () => {
      expect((await request(app).get(`/api/reviews/${projectId}/checklist`).set(as(users.outsider))).status).toBe(403);
      expect((await request(app).get(`/api/reviews/${projectId}/checklist`).set(as(users.reviewer))).status).toBe(200);
      expect((await request(app).post(`/api/reviews/${projectId}/checklist`).set(as(users.reviewer)).send({ templateId: 'x' })).status).toBe(403);
    });

    it('no longer offers an auto-fill that did nothing', async () => {
      expect((await request(app).post(`/api/checklist/${checklistId}/auto-fill`).set(as(users.owner))).status).toBe(404);
    });
  });

  describe('snowballing candidates', () => {
    it('keeps outsiders out and reviewers from changing anything', async () => {
      expect((await request(app).get(`/api/candidate-papers`).query({ processId: `rp_${projectId}` }).set(as(users.outsider))).status).toBe(403);
      expect((await request(app).get(`/api/candidate-papers`).query({ processId: `rp_${projectId}` }).set(as(users.reviewer))).status).toBe(200);
      expect((await request(app).post('/api/candidate-papers/select').set(as(users.reviewer)).send({ projectId, candidateIds: ['x'] })).status).toBe(403);
      expect((await request(app).post('/api/papers/missing/extract-references').set(as(users.owner))).status).toBe(404);
    });
  });

  describe('identification phase', () => {
    it('allows only the project owner to delete a batch and its imported papers', async () => {
      const base = `/api/identification-processes/${projectId}/import-batches`;
      const batchId = `ac-batch-${run}`;
      const importedPaperId = `ac-imported-${run}`;
      const duplicatePaperId = `ac-duplicate-${run}`;
      const projectRef = db.collection('projects').doc(projectId);

      await projectRef.collection('importBatches').doc(batchId).set({
        id: batchId,
        paperIds: [importedPaperId, duplicatePaperId],
      });
      await db.collection('papers').doc(importedPaperId).set({
        id: importedPaperId,
        projectId,
        importBatchId: batchId,
        title: 'Imported paper',
      });
      await db.collection('papers').doc(duplicatePaperId).set({
        id: duplicatePaperId,
        projectId,
        title: 'Existing duplicate paper',
      });

      expect((await request(app).delete(`${base}/${batchId}`).set(as(users.reviewer))).status).toBe(403);
      const deleted = await request(app).delete(`${base}/${batchId}`).set(as(users.owner));

      expect(deleted.status).toBe(200);
      expect((await projectRef.collection('importBatches').doc(batchId).get()).exists).toBe(false);
      expect((await db.collection('papers').doc(importedPaperId).get()).exists).toBe(false);
      expect((await db.collection('papers').doc(duplicatePaperId).get()).exists).toBe(true);
      await db.collection('papers').doc(duplicatePaperId).delete();
    });

    it('is started, completed and reopened by the project owner only', async () => {
      const base = `/api/identification-processes/${projectId}`;

      for (const action of ['start', 'complete', 'reopen']) {
        expect((await request(app).post(`${base}/${action}`).set(as(users.reviewer))).status).toBe(403);
        expect((await request(app).post(`${base}/${action}`).set(as(users.outsider))).status).toBe(403);
      }
      expect((await request(app).post('/api/identification-processes/missing-project/start').set(as(users.owner))).status).toBe(404);
      expect((await db.collection('projects').doc('missing-project').get()).exists).toBe(false);

      const started = await request(app).post(`${base}/start`).set(as(users.owner));
      expect([started.status, started.body.data.statusText]).toEqual([200, 'InProgress']);

      const emptyCompletion = await request(app).post(`${base}/complete`).set(as(users.owner));
      expect(emptyCompletion.status).toBe(409);

      const strategyId = `ac-search-${run}`;
      await db.collection('projects').doc(projectId).collection('searchExecutions').doc(strategyId).set({
        id: strategyId,
        projectId,
      });
      const done = await request(app).post(`${base}/complete`).set(as(users.owner));
      expect([done.status, done.body.data.statusText]).toEqual([200, 'Completed']);
      expect((await request(app).post(`${base}/reopen`).set(as(users.owner))).status).toBe(200);

      const identification = (await db.collection('projects').doc(projectId).get()).data()?.identification;
      expect(identification).toMatchObject({ status: 1, statusText: 'InProgress', completedAt: null });
      expect(identification.startedAt).toEqual(expect.any(String));
    });
  });

  describe('master sources', () => {
    it('does not list available sources to a request without a valid token', async () => {
      expect((await request(app).get('/api/master-sources/available').set({ Authorization: 'Bearer not-a-token' })).status).toBe(401);
    });
  });
});
