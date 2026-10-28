export type CrossPaperRelationKind = 'supports' | 'contradicts' | 'qualifies';

export interface CrossPaperEvidenceReference {
  evidence_id: string;
  component: string;
  section: string | null;
  quote: string;
}

type GraphRecord = Record<string, unknown>;

function isGroundedEvidenceList(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const evidence = item as GraphRecord;
    return typeof evidence.evidence_id === 'string' && evidence.evidence_id.length > 0
      && typeof evidence.quote === 'string' && evidence.quote.trim().length > 0;
  });
}

export function validateAifEdgeSemantics(nodes: unknown[], edges: unknown[]): Array<{ code: string; message: string; path?: string }> {
  const issues: Array<{ code: string; message: string; path?: string }> = [];
  const nodeById = new Map<string, GraphRecord>();
  for (const [index, value] of nodes.entries()) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const node = value as GraphRecord;
    if (typeof node.node_id !== 'string' || !node.node_id) continue;
    if (nodeById.has(node.node_id)) issues.push({ code: 'AIF_DUPLICATE_NODE_ID', path: `nodes[${index}].node_id`, message: `AIF node ID ${node.node_id} is duplicated.` });
    else nodeById.set(node.node_id, node);
  }

  const seenEdgeIds = new Set<string>();
  for (const [index, value] of edges.entries()) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const edge = value as GraphRecord;
    const source = nodeById.get(String(edge.source));
    const target = nodeById.get(String(edge.target));
    if (typeof edge.edge_id === 'string') {
      if (seenEdgeIds.has(edge.edge_id)) issues.push({ code: 'AIF_DUPLICATE_EDGE_ID', path: `edges[${index}].edge_id`, message: `AIF edge ID ${edge.edge_id} is duplicated.` });
      seenEdgeIds.add(edge.edge_id);
    }
    if (!source || !target) {
      issues.push({ code: 'AIF_DANGLING_EDGE', path: `edges[${index}]`, message: 'An AIF edge references a node that is not in the graph.' });
      continue;
    }
    if (!((source.type === 'I' && target.type === 'S') || (source.type === 'S' && target.type === 'I'))) {
      issues.push({ code: 'AIF_INVALID_EDGE_ENDPOINTS', path: `edges[${index}]`, message: 'AIF edges must connect an information node and an inference or conflict scheme node.' });
    }
  }

  for (const [index, scheme] of nodes.entries()) {
    if (!scheme || typeof scheme !== 'object' || Array.isArray(scheme)) continue;
    const node = scheme as GraphRecord;
    if (node.type !== 'S' || typeof node.node_id !== 'string') continue;
    const incoming = edges.filter((edge): edge is GraphRecord => Boolean(edge && typeof edge === 'object' && !Array.isArray(edge) && (edge as GraphRecord).target === node.node_id));
    const outgoing = edges.filter((edge): edge is GraphRecord => Boolean(edge && typeof edge === 'object' && !Array.isArray(edge) && (edge as GraphRecord).source === node.node_id));
    const incomingRole = node.scheme_type === 'CA' ? 'attacking_information' : 'premise';
    const outgoingRole = node.scheme_type === 'CA' ? 'attacked_information' : 'conclusion';
    if (node.scheme_type !== 'RA' && node.scheme_type !== 'CA') {
      issues.push({ code: 'AIF_UNKNOWN_SCHEME_TYPE', path: `nodes[${index}].scheme_type`, message: 'AIF scheme nodes must be RA or CA.' });
      continue;
    }
    if (incoming.length === 0 || incoming.some((edge) => edge.role !== incomingRole)) {
      issues.push({ code: 'AIF_INVALID_PREMISE_ROLE', path: `nodes[${index}]`, message: `${node.scheme_type} scheme inputs must use the ${incomingRole} role.` });
    }
    if (outgoing.length !== 1 || outgoing[0]?.role !== outgoingRole) {
      issues.push({ code: 'AIF_INVALID_CONCLUSION_ROLE', path: `nodes[${index}]`, message: `${node.scheme_type} scheme must have one ${outgoingRole} output.` });
    }
    const extensions = node.extensions && typeof node.extensions === 'object' && !Array.isArray(node.extensions) ? node.extensions as GraphRecord : {};
    const relation = extensions.relation;
    if ((relation === 'supports' || relation === 'qualifies') && node.scheme_type !== 'RA' || relation === 'contradicts' && node.scheme_type !== 'CA') {
      issues.push({ code: 'AIF_RELATION_SCHEME_MISMATCH', path: `nodes[${index}].scheme_type`, message: `Cross-paper relation ${String(relation)} is mapped to the wrong AIF scheme type.` });
    }
    if (relation === 'supports' || relation === 'contradicts' || relation === 'qualifies') {
      const sourceEvidence = extensions.source_evidence;
      const targetEvidence = extensions.target_evidence;
      if (!isGroundedEvidenceList(sourceEvidence) || !isGroundedEvidenceList(targetEvidence)) {
        issues.push({ code: 'AIF_RELATION_UNGROUNDED', path: `nodes[${index}].extensions`, message: 'Cross-paper AIF relations must carry verified evidence from both papers.' });
      }
    } else if (node.scheme_id === 'toulmin_inference') {
      const hasVerifiedGround = incoming.some((edge) => {
        if (edge.role !== 'premise') return false;
        const premise = nodeById.get(String(edge.source));
        const premiseExtensions = premise?.extensions && typeof premise.extensions === 'object' && !Array.isArray(premise.extensions) ? premise.extensions as GraphRecord : {};
        if (premiseExtensions.toulmin_role !== 'grounds' && premiseExtensions.toulmin_role !== 'backing') return false;
        return Array.isArray(premise?.provenance) && premise.provenance.some((item) => item && typeof item === 'object' && !Array.isArray(item) && (item as GraphRecord).source_type === 'paper' && typeof (item as GraphRecord).source_quote === 'string' && Boolean(((item as GraphRecord).source_quote as string).trim()));
      });
      if (!hasVerifiedGround) issues.push({ code: 'AIF_INFERENCE_UNGROUNDED', path: `nodes[${index}]`, message: 'A Toulmin inference edge must include a source-verified ground or backing premise.' });
    }
  }
  return issues;
}

export function buildCrossPaperRelationAif(input: {
  relation: CrossPaperRelationKind;
  sourceNodeId: string;
  targetNodeId: string;
  schemeNodeId: string;
  firstEdgeNumber: number;
  rationale: string;
  sourceEvidence: CrossPaperEvidenceReference[];
  targetEvidence: CrossPaperEvidenceReference[];
}) {
  const isAttack = input.relation === 'contradicts';
  const label = input.relation === 'supports'
    ? 'Cross-paper support'
    : input.relation === 'contradicts'
      ? 'Cross-paper conflict'
      : 'Cross-paper qualification';
  const schemeId = input.relation === 'supports'
    ? 'cross_paper_support'
    : input.relation === 'contradicts'
      ? 'cross_paper_conflict'
      : 'cross_paper_qualification';
  const sourceRole = isAttack ? 'attacking_information' : 'premise';
  const targetRole = isAttack ? 'attacked_information' : 'conclusion';
  const edges = [
    { edge_id: `E${input.firstEdgeNumber}`, source: input.sourceNodeId, target: input.schemeNodeId, role: sourceRole },
    { edge_id: `E${input.firstEdgeNumber + 1}`, source: input.schemeNodeId, target: input.targetNodeId, role: targetRole },
  ];

  return {
    scheme: {
      node_id: input.schemeNodeId,
      type: 'S' as const,
      scheme_type: isAttack ? 'CA' as const : 'RA' as const,
      label,
      scheme_id: schemeId,
      description: input.rationale,
      extensions: {
        source_type: 'model',
        relation: input.relation,
        source_evidence: input.sourceEvidence,
        target_evidence: input.targetEvidence,
      },
    },
    edges,
  };
}
