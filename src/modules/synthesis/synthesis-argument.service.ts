import { createHash } from 'node:crypto';
import type { DocumentData, DocumentReference } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { hydratePapers } from '../papers/paper-assets.js';
import { loadRunningProject, projectRefOf } from './synthesis-phase.service.js';
import type {
  ArgumentEdge,
  ArgumentGraph,
  ArgumentGraphStatus,
  ArgumentGraphSummary,
  ArgumentLinkType,
  ArgumentNode,
  ArgumentSourceAnchor,
  ArgumentWeb,
  ArgumentWebEdge,
  ArgumentWebLink,
  ArgumentWebNode,
} from './synthesis-argument.types.js';

const GRAPHS = 'synthesisArgumentGraphs';
const LINKS = 'argumentWebLinks';
const APPROVED = 'APPROVED' satisfies ArgumentGraphStatus;

interface GraphInput {
  expectedVersion?: number;
  nodes: Array<{
    id: string;
    type: ArgumentNode['type'];
    text: string;
    normalizedClaimId?: string | null;
    source?: Partial<ArgumentSourceAnchor> | null;
  }>;
  edges: ArgumentEdge[];
}

interface LinkInput {
  fromPaperId: string;
  fromNodeId: string;
  toPaperId: string;
  toNodeId: string;
  relation: ArgumentLinkType;
  note?: string | null;
}

const text = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);
const nullableText = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const nullableNumber = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const stringArray = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

const graphId = (projectId: string, paperId: string): string => `${projectId}__${paperId}`;
const webNodeId = (paperId: string, nodeId: string): string => `${paperId}::${nodeId}`;

const sourceAnchor = (source: DocumentData | null | undefined): ArgumentSourceAnchor | null => {
  if (!source || typeof source.exactQuote !== 'string' || !source.exactQuote.trim()) return null;
  return {
    exactQuote: source.exactQuote,
    sourceAssetId: nullableText(source.sourceAssetId),
    sourceRevision: nullableText(source.sourceRevision),
    sourceHash: nullableText(source.sourceHash),
    startOffset: nullableNumber(source.startOffset),
    endOffset: nullableNumber(source.endOffset),
    pdfPage: nullableNumber(source.pdfPage),
    section: nullableText(source.section),
    paragraph: nullableText(source.paragraph),
    pdfHighlightCoordinates: nullableText(source.pdfHighlightCoordinates),
    quoteHash: text(source.quoteHash, createHash('sha256').update(source.exactQuote).digest('hex')),
  };
};

const toNode = (data: DocumentData): ArgumentNode => ({
  id: text(data.id),
  type: data.type,
  text: text(data.text),
  normalizedClaimId: nullableText(data.normalizedClaimId),
  source: sourceAnchor(data.source),
});

const toEdge = (data: DocumentData): ArgumentEdge => ({
  id: text(data.id),
  fromNodeId: text(data.fromNodeId),
  toNodeId: text(data.toNodeId),
});

const toGraph = (projectId: string, document: { id: string; data: () => DocumentData | undefined }): ArgumentGraph => {
  const data = document.data() ?? {};
  return {
    id: document.id,
    projectId,
    paperId: text(data.paperId),
    paperTitle: text(data.paperTitle),
    status: data.status,
    version: Number(data.version) || 1,
    nodes: Array.isArray(data.nodes) ? data.nodes.map((node) => toNode(node as DocumentData)) : [],
    edges: Array.isArray(data.edges) ? data.edges.map((edge) => toEdge(edge as DocumentData)) : [],
    createdById: text(data.createdById),
    createdAt: text(data.createdAt),
    modifiedAt: text(data.modifiedAt),
    submittedById: nullableText(data.submittedById),
    submittedAt: nullableText(data.submittedAt),
    approvedById: nullableText(data.approvedById),
    approvedAt: nullableText(data.approvedAt),
  };
};

const toLink = (document: { id: string; data: () => DocumentData | undefined }): ArgumentWebLink => {
  const data = document.data() ?? {};
  return {
    id: document.id,
    projectId: text(data.projectId),
    fromPaperId: text(data.fromPaperId),
    fromNodeId: text(data.fromNodeId),
    toPaperId: text(data.toPaperId),
    toNodeId: text(data.toNodeId),
    relation: data.relation,
    note: nullableText(data.note),
    createdById: text(data.createdById),
    createdAt: text(data.createdAt),
  };
};

const requireText = (value: unknown, message: string): string => {
  if (typeof value !== 'string' || !value.trim()) throw new BadRequestError(message, 'INVALID_ARGUMENT_GRAPH');
  return value.trim();
};

const validateGraph = (input: GraphInput): ArgumentNode[] => {
  const nodeIds = new Set<string>();
  const nodes = input.nodes.map((raw) => {
    const id = requireText(raw.id, 'Argument node id is required');
    if (nodeIds.has(id)) throw new BadRequestError(`Argument node ${id} is duplicated`, 'INVALID_ARGUMENT_GRAPH');
    nodeIds.add(id);

    const node: ArgumentNode = {
      id,
      type: raw.type,
      text: requireText(raw.text, `Argument node ${id} text is required`),
      normalizedClaimId: raw.normalizedClaimId?.trim() || null,
      source: null,
    };
    if (node.type === 'I') {
      const quote = raw.source?.exactQuote;
      if (typeof quote !== 'string' || !quote.trim()) {
        throw new BadRequestError(`Information node ${id} must include an exact quote`, 'ARGUMENT_EVIDENCE_REQUIRED');
      }
    }
    if (raw.source) {
      const exactQuote = requireText(raw.source.exactQuote, `Argument node ${id} exact quote is required`);
      node.source = {
        exactQuote,
        sourceAssetId: raw.source.sourceAssetId ?? null,
        sourceRevision: raw.source.sourceRevision ?? null,
        sourceHash: raw.source.sourceHash ?? null,
        startOffset: raw.source.startOffset ?? null,
        endOffset: raw.source.endOffset ?? null,
        pdfPage: raw.source.pdfPage ?? null,
        section: raw.source.section ?? null,
        paragraph: raw.source.paragraph ?? null,
        pdfHighlightCoordinates: raw.source.pdfHighlightCoordinates ?? null,
        quoteHash: createHash('sha256').update(exactQuote).digest('hex'),
      };
    }
    return node;
  });

  const edgeIds = new Set<string>();
  for (const raw of input.edges) {
    const id = requireText(raw.id, 'Argument edge id is required');
    if (edgeIds.has(id)) throw new BadRequestError(`Argument edge ${id} is duplicated`, 'INVALID_ARGUMENT_GRAPH');
    edgeIds.add(id);
    if (!nodeIds.has(raw.fromNodeId) || !nodeIds.has(raw.toNodeId)) {
      throw new BadRequestError(`Argument edge ${id} references an unknown node`, 'INVALID_ARGUMENT_GRAPH');
    }
    if (raw.fromNodeId === raw.toNodeId) {
      throw new BadRequestError(`Argument edge ${id} cannot point to itself`, 'INVALID_ARGUMENT_GRAPH');
    }
    const from = nodes.find((node) => node.id === raw.fromNodeId)!;
    const to = nodes.find((node) => node.id === raw.toNodeId)!;
    if (from.type === 'I' && to.type === 'I') {
      throw new BadRequestError('AIF does not allow a direct I-node to I-node edge', 'INVALID_ARGUMENT_GRAPH');
    }
  }
  return nodes;
};

export class SynthesisArgumentService {
  private graphsRef(projectId: string) {
    return projectRefOf(projectId).collection(GRAPHS);
  }

  private linksRef(projectId: string) {
    return projectRefOf(projectId).collection(LINKS);
  }

  private async requireIncludedPaper(projectId: string, paperId: string): Promise<{ ref: DocumentReference; title: string }> {
    const ref = projectRefOf(projectId).collection('papers').doc(paperId);
    const snapshot = await ref.get();
    const data = snapshot.data() ?? {};
    if (!snapshot.exists || data.status !== 'INCLUDED' || data.isDuplicate === true) {
      throw new NotFoundError('Argument graph paper must be an included, non-duplicate paper', 'ARGUMENT_PAPER_NOT_FOUND');
    }
    return { ref, title: text(data.title, paperId) };
  }

  async getGraph(projectId: string, paperId: string, canSeeDrafts = false): Promise<ArgumentGraph | null> {
    await this.requireIncludedPaper(projectId, paperId);
    const snapshot = await this.graphsRef(projectId).doc(paperId).get();
    if (!snapshot.exists) return null;
    const graph = toGraph(projectId, snapshot);
    return canSeeDrafts || graph.status === APPROVED ? graph : null;
  }

  async listGraphs(projectId: string, canSeeDrafts = false): Promise<ArgumentGraphSummary[]> {
    const paperSnapshot = await projectRefOf(projectId).collection('papers').where('status', '==', 'INCLUDED').get();
    const papers = await hydratePapers(
      paperSnapshot.docs
        .filter((document) => document.data().isDuplicate !== true)
        .map((document) => ({ ...document.data(), id: document.id })),
    );
    const graphSnapshot = await this.graphsRef(projectId).get();
    const byPaper = new Map(graphSnapshot.docs.map((document) => [document.id, toGraph(projectId, document)]));
    return papers
      .map((paper) => {
        const graph = byPaper.get(paper.id);
        if (graph && (!canSeeDrafts && graph.status !== APPROVED)) {
          return { id: graph.id, paperId: paper.id, paperTitle: paper.title, status: 'NOT_STARTED' as const, version: 0, nodeCount: 0, edgeCount: 0, modifiedAt: null };
        }
        return graph
          ? { id: graph.id, paperId: paper.id, paperTitle: paper.title, status: graph.status, version: graph.version, nodeCount: graph.nodes.length, edgeCount: graph.edges.length, modifiedAt: graph.modifiedAt }
          : { id: graphId(projectId, paper.id), paperId: paper.id, paperTitle: paper.title, status: 'NOT_STARTED' as const, version: 0, nodeCount: 0, edgeCount: 0, modifiedAt: null };
      })
      .sort((a, b) => a.paperTitle.localeCompare(b.paperTitle));
  }

  async upsertGraph(projectId: string, paperId: string, actorId: string, input: GraphInput): Promise<ArgumentGraph> {
    await loadRunningProject(projectRefOf(projectId), 'edit an argument graph');
    const paper = await this.requireIncludedPaper(projectId, paperId);
    const nodes = validateGraph(input);
    const graphRef = this.graphsRef(projectId).doc(paperId);
    const existingSnapshot = await graphRef.get();
    const existing = existingSnapshot.exists ? toGraph(projectId, existingSnapshot) : null;
    if (existing?.status === APPROVED) {
      throw new ConflictError('Approved argument graphs are read-only; reopen Synthesis before editing', 'ARGUMENT_GRAPH_APPROVED');
    }
    if (input.expectedVersion !== undefined && input.expectedVersion !== (existing?.version ?? 0)) {
      throw new ConflictError('Argument graph changed since it was loaded', 'ARGUMENT_GRAPH_VERSION_CONFLICT');
    }
    const now = new Date().toISOString();
    const data = {
      projectId,
      paperId,
      paperTitle: paper.title,
      status: 'DRAFT' as const,
      version: (existing?.version ?? 0) + 1,
      nodes,
      edges: input.edges,
      createdById: existing?.createdById ?? actorId,
      createdAt: existing?.createdAt ?? now,
      modifiedAt: now,
      submittedById: null,
      submittedAt: null,
      approvedById: null,
      approvedAt: null,
    };
    await graphRef.set(data);
    return toGraph(projectId, { id: paperId, data: () => data });
  }

  async submitGraph(projectId: string, paperId: string, actorId: string): Promise<ArgumentGraph> {
    await loadRunningProject(projectRefOf(projectId), 'submit an argument graph');
    const graphRef = this.graphsRef(projectId).doc(paperId);
    const snapshot = await graphRef.get();
    if (!snapshot.exists) throw new NotFoundError('Argument graph not found', 'ARGUMENT_GRAPH_NOT_FOUND');
    const graph = toGraph(projectId, snapshot);
    if (graph.status === APPROVED) return graph;
    if (!graph.nodes.some((node) => node.type === 'I')) {
      throw new BadRequestError('Argument graph needs at least one information node', 'ARGUMENT_GRAPH_EMPTY');
    }
    const now = new Date().toISOString();
    await graphRef.update({ status: 'SUBMITTED', submittedById: actorId, submittedAt: now, modifiedAt: now });
    return toGraph(projectId, { id: paperId, data: () => ({ ...graph, status: 'SUBMITTED', submittedById: actorId, submittedAt: now, modifiedAt: now }) });
  }

  async approveGraph(projectId: string, paperId: string, actorId: string): Promise<ArgumentGraph> {
    await loadRunningProject(projectRefOf(projectId), 'approve an argument graph');
    const graphRef = this.graphsRef(projectId).doc(paperId);
    const snapshot = await graphRef.get();
    if (!snapshot.exists) throw new NotFoundError('Argument graph not found', 'ARGUMENT_GRAPH_NOT_FOUND');
    const graph = toGraph(projectId, snapshot);
    if (graph.status === 'DRAFT') throw new ConflictError('Submit the argument graph before approving it', 'ARGUMENT_GRAPH_NOT_SUBMITTED');
    if (graph.status === APPROVED) return graph;
    const now = new Date().toISOString();
    await graphRef.update({ status: APPROVED, approvedById: actorId, approvedAt: now, modifiedAt: now });
    return toGraph(projectId, { id: paperId, data: () => ({ ...graph, status: APPROVED, approvedById: actorId, approvedAt: now, modifiedAt: now }) });
  }

  async getArgumentWeb(projectId: string, canSeeDrafts = false): Promise<ArgumentWeb> {
    const snapshot = await this.graphsRef(projectId).get();
    const graphs = snapshot.docs.map((document) => toGraph(projectId, document)).filter((graph) => canSeeDrafts || graph.status === APPROVED);
    const approvedGraphs = graphs.filter((graph) => graph.status === APPROVED);
    const nodes: ArgumentWebNode[] = approvedGraphs.flatMap((graph) => graph.nodes.map((node) => ({
      ...node,
      webNodeId: webNodeId(graph.paperId, node.id),
      paperId: graph.paperId,
      paperTitle: graph.paperTitle,
      graphId: graph.id,
    })));
    const graphEdges: ArgumentWebEdge[] = approvedGraphs.flatMap((graph) => graph.edges.map((edge) => ({
      ...edge,
      webFromNodeId: webNodeId(graph.paperId, edge.fromNodeId),
      webToNodeId: webNodeId(graph.paperId, edge.toNodeId),
      paperId: graph.paperId,
    })));
    const linkSnapshot = await this.linksRef(projectId).get();
    const graphStatus = new Map(graphs.map((graph) => [graph.paperId, graph.status]));
    const links = linkSnapshot.docs
      .map(toLink)
      .filter((link) => graphStatus.get(link.fromPaperId) === APPROVED && graphStatus.get(link.toPaperId) === APPROVED);
    return {
      totalGraphs: graphs.length,
      approvedGraphs: approvedGraphs.length,
      totalNodes: nodes.length,
      totalEdges: graphEdges.length,
      totalLinks: links.length,
      nodes,
      graphEdges,
      links,
    };
  }

  async createLink(projectId: string, actorId: string, input: LinkInput): Promise<ArgumentWebLink> {
    await loadRunningProject(projectRefOf(projectId), 'link argument graphs');
    if (input.fromPaperId === input.toPaperId) {
      throw new BadRequestError('Argument Web links must connect two different papers', 'INVALID_ARGUMENT_LINK');
    }
    const [from, to] = await Promise.all([
      this.getGraph(projectId, input.fromPaperId, true),
      this.getGraph(projectId, input.toPaperId, true),
    ]);
    if (!from || from.status !== APPROVED || !to || to.status !== APPROVED) {
      throw new ConflictError('Both source and target graphs must be approved before linking them', 'ARGUMENT_GRAPH_NOT_APPROVED');
    }
    const fromNode = from.nodes.find((node) => node.id === input.fromNodeId);
    const toNode = to.nodes.find((node) => node.id === input.toNodeId);
    if (!fromNode || !toNode) throw new NotFoundError('Argument link node not found', 'ARGUMENT_NODE_NOT_FOUND');
    if (input.relation === 'MA' && (fromNode.type !== 'I' || toNode.type !== 'I')) {
      throw new BadRequestError('MA normalization links must connect information nodes', 'INVALID_ARGUMENT_LINK');
    }
    const existing = await this.linksRef(projectId).get();
    if (existing.docs.some((document) => {
      const link = document.data();
      return link.fromPaperId === input.fromPaperId && link.fromNodeId === input.fromNodeId
        && link.toPaperId === input.toPaperId && link.toNodeId === input.toNodeId && link.relation === input.relation;
    })) {
      throw new ConflictError('This Argument Web link already exists', 'ARGUMENT_LINK_EXISTS');
    }
    const ref = this.linksRef(projectId).doc();
    const data = {
      projectId,
      fromPaperId: input.fromPaperId,
      fromNodeId: input.fromNodeId,
      toPaperId: input.toPaperId,
      toNodeId: input.toNodeId,
      relation: input.relation,
      note: input.note ?? null,
      createdById: actorId,
      createdAt: new Date().toISOString(),
    };
    await ref.set(data);
    return toLink({ id: ref.id, data: () => data });
  }

  async deleteLink(projectId: string, linkId: string): Promise<void> {
    await loadRunningProject(projectRefOf(projectId), 'remove an Argument Web link');
    const ref = this.linksRef(projectId).doc(linkId);
    if (!(await ref.get()).exists) throw new NotFoundError('Argument Web link not found', 'ARGUMENT_LINK_NOT_FOUND');
    await ref.delete();
  }
}
