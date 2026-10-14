import type {
  ExtractionField,
  ExtractionFieldOption,
  ExtractionSection,
  ExtractionTemplateInput,
} from './extraction.types.js';

export interface ExtractionTemplatePreset extends ExtractionTemplateInput {
  presetId: string;
  projectId: string;
}

type FieldSpec = {
  key: string;
  name: string;
  instruction: string;
  fieldType: ExtractionField['fieldType'];
  isRequired?: boolean;
  options?: string[];
};

type SectionSpec = {
  key: string;
  name: string;
  fields: FieldSpec[];
};

function buildField(
  presetId: string,
  sectionId: string,
  spec: FieldSpec,
  orderIndex: number,
): ExtractionField {
  const fieldId = `preset_${presetId}_${spec.key}`;
  const options: ExtractionFieldOption[] = (spec.options || []).map((value, index) => ({
    optionId: `${fieldId}_option_${index + 1}`,
    fieldId,
    value,
    displayOrder: index + 1,
  }));

  return {
    fieldId,
    sectionId,
    name: spec.name,
    instruction: spec.instruction,
    fieldType: spec.fieldType,
    isRequired: spec.isRequired ?? false,
    orderIndex,
    options,
    subFields: [],
  };
}

function buildPreset(
  presetId: string,
  name: string,
  description: string,
  projectId: string,
  sectionSpecs: SectionSpec[],
): ExtractionTemplatePreset {
  const sections: ExtractionSection[] = sectionSpecs.map((spec, sectionIndex) => {
    const sectionId = `preset_${presetId}_${spec.key}`;
    const fields = spec.fields.map((field, fieldIndex) =>
      buildField(presetId, sectionId, field, fieldIndex + 1),
    );

    return {
      sectionId,
      name: spec.name,
      orderIndex: sectionIndex + 1,
      sectionType: 0,
      fields,
    };
  });

  return {
    presetId,
    projectId,
    name,
    description,
    sections,
    fields: sections.flatMap((section) => section.fields),
  };
}

const text = (
  key: string,
  name: string,
  instruction: string,
  isRequired = false,
): FieldSpec => ({ key, name, instruction, fieldType: 0, isRequired });

const integer = (
  key: string,
  name: string,
  instruction: string,
  isRequired = false,
): FieldSpec => ({ key, name, instruction, fieldType: 1, isRequired });

const select = (
  key: string,
  name: string,
  instruction: string,
  options: string[],
  isRequired = false,
): FieldSpec => ({ key, name, instruction, fieldType: 4, options, isRequired });

const multiSelect = (
  key: string,
  name: string,
  instruction: string,
  options: string[],
  isRequired = false,
): FieldSpec => ({ key, name, instruction, fieldType: 5, options, isRequired });

function buildStandardSlrPreset(projectId: string): ExtractionTemplatePreset {
  return buildPreset(
    'standard_slr',
    'Standard SLR',
    'General-purpose extraction form for systematic literature reviews.',
    projectId,
    [
      {
        key: 'identification',
        name: 'Identification',
        fields: [
          text('study_title', 'Study title', 'Full title of the article.', true),
          text('authors', 'Authors', 'Authors of the study.'),
          integer('publication_year', 'Publication year', 'Year the article was published.', true),
          text('doi', 'DOI / persistent ID', 'DOI or another persistent identifier.'),
          text('venue', 'Venue', 'Journal, conference, repository, or other publication venue.'),
        ],
      },
      {
        key: 'study_design',
        name: 'Study design',
        fields: [
          select('study_type', 'Study type', 'Design or publication type reported by the authors.', [
            'Experiment', 'Case study', 'Survey', 'Benchmark', 'Systematic review', 'Systematic mapping', 'Other',
          ], true),
          text('research_questions', 'Research aim / questions', 'Research questions or stated study objectives.'),
          text('population_context', 'Population / context', 'Participants, systems, datasets, or setting studied.'),
        ],
      },
      {
        key: 'results',
        name: 'Results',
        fields: [
          text('main_findings', 'Main findings', 'Main results and findings reported by the study.', true),
          text('outcomes_metrics', 'Outcomes / metrics', 'Outcomes, metrics, units, aggregation, and timing.'),
          text('conclusions', 'Conclusions', 'Conclusions stated by the authors.'),
        ],
      },
      {
        key: 'limitations',
        name: 'Limitations and threats',
        fields: [
          text('limitations', 'Limitations / threats', 'Limitations and threats to validity.'),
        ],
      },
      {
        key: 'provenance',
        name: 'Evidence and provenance',
        fields: [
          text('evidence_quote', 'Evidence quote', 'Short quote supporting the extracted value.'),
          text('evidence_location', 'Evidence location', 'Page, table, figure, section, or URL.'),
        ],
      },
    ],
  );
}

function buildMicroservicesPreset(projectId: string): ExtractionTemplatePreset {
  return buildPreset(
    'empirical_software_engineering',
    'Empirical Software Engineering / Microservices',
    'Extraction form for empirical software engineering and microservices studies.',
    projectId,
    [
      {
        key: 'identification',
        name: 'Identification',
        fields: [
          text('study_title', 'Study title', 'Full title of the article.', true),
          text('authors', 'Authors', 'Authors of the study.'),
          integer('publication_year', 'Publication year', 'Year the article was published.', true),
          text('doi', 'DOI', 'DOI or persistent identifier.'),
        ],
      },
      {
        key: 'context',
        name: 'Microservices context',
        fields: [
          select('study_type', 'Study type', 'Empirical design used by the study.', [
            'Experiment', 'Case study', 'Survey', 'Benchmark', 'Systematic mapping', 'Other',
          ], true),
          multiSelect('microservice_patterns', 'Microservice pattern / topic', 'Architecture pattern or topic investigated.', [
            'Saga', 'Event-driven', 'REST / gRPC', 'Service mesh', 'Resilience', 'Observability', 'Security', 'Other',
          ], true),
          text('application_domain', 'Application domain', 'Application or industry domain.'),
          text('system_scale', 'System scale', 'Number of services, nodes, requests, or dataset size.'),
        ],
      },
      {
        key: 'methods',
        name: 'Research methods',
        fields: [
          text('research_questions', 'Research questions', 'RQ1, RQ2, or stated objectives.'),
          text('dataset_source', 'Dataset / source', 'Dataset, workload, production trace, or synthetic data.'),
          text('baseline_comparator', 'Baseline / comparator', 'Baseline architecture, implementation, or control group.'),
          text('environment_tools', 'Environment and tools', 'Cloud, OS, language, framework, and versions.'),
        ],
      },
      {
        key: 'results',
        name: 'Results',
        fields: [
          multiSelect('performance_metrics', 'Performance metrics', 'Metrics used to evaluate the system.', [
            'Latency', 'Throughput', 'Error rate', 'CPU', 'Memory', 'Availability', 'Cost', 'Security', 'Other',
          ]),
          text('quantitative_results', 'Main quantitative results', 'Values, units, aggregation, uncertainty, and measurement timing.'),
          text('main_findings', 'Main findings', 'Most important findings of the study.', true),
          text('tradeoffs', 'Trade-offs', 'Performance, consistency, cost, complexity, or security trade-offs.'),
        ],
      },
      {
        key: 'validity_reproducibility',
        name: 'Validity and reproducibility',
        fields: [
          text('threats_to_validity', 'Threats to validity', 'Internal, external, construct, and conclusion validity.'),
          select('artifact_availability', 'Code / data / config availability', 'Availability of research artifacts.', [
            'Open', 'Restricted', 'On request', 'Not available', 'Not reported',
          ]),
          text('artifact_url', 'Artifact URL / repository', 'Repository, DOI, or artifact archive.'),
        ],
      },
      {
        key: 'provenance',
        name: 'Evidence and provenance',
        fields: [
          text('evidence_quote', 'Evidence quote', 'Short quote supporting the extracted value.'),
          text('evidence_location', 'Evidence location', 'Page, table, figure, section, or URL.'),
        ],
      },
    ],
  );
}

function buildOpenSciencePreset(projectId: string): ExtractionTemplatePreset {
  return buildPreset(
    'open_science_reproducibility',
    'Open Science / Reproducibility',
    'Extraction form for transparency, research objects, and reproducibility evidence.',
    projectId,
    [
      {
        key: 'study_transparency',
        name: 'Study transparency',
        fields: [
          select('preregistration_status', 'Preregistration status', 'Whether the study was preregistered.', [
            'Registered', 'Not registered', 'Not applicable', 'Not reported',
          ]),
          text('preregistration_url', 'Preregistration URL / DOI', 'Persistent identifier for the preregistration.'),
          select('protocol_status', 'Protocol status', 'Availability of the study protocol.', [
            'Shared', 'Available on request', 'Not shared', 'Not applicable', 'Not reported',
          ]),
          select('analysis_plan_status', 'Analysis plan status', 'Availability or registration of the analysis plan.', [
            'Preregistered', 'Shared', 'Not shared', 'Not applicable', 'Not reported',
          ]),
        ],
      },
      {
        key: 'research_objects',
        name: 'Research objects',
        fields: [
          select('data_availability', 'Data availability', 'Availability of the underlying data.', [
            'Open', 'Restricted', 'On request', 'Not available', 'Not reported',
          ], true),
          text('data_repository', 'Data repository / DOI', 'Repository and persistent identifier for data.'),
          text('data_license', 'Data license', 'License or access terms for the data.'),
          select('code_availability', 'Code availability', 'Availability of analysis or implementation code.', [
            'Open', 'Restricted', 'On request', 'Not available', 'Not reported',
          ], true),
          text('code_repository', 'Code repository / DOI', 'Repository and persistent identifier for code.'),
          text('code_license', 'Code license', 'License for the code.'),
          select('materials_availability', 'Materials availability', 'Availability of instruments, materials, or configurations.', [
            'Open', 'Restricted', 'On request', 'Not applicable', 'Not reported',
          ]),
        ],
      },
      {
        key: 'verification',
        name: 'Verification',
        fields: [
          text('computational_environment', 'Computational environment', 'Container, lockfile, OS, dependency versions, or hardware.'),
          text('workflow_scripts', 'Workflow / analysis scripts', 'Notebook, command, CI workflow, or pipeline.'),
          text('version_commit', 'Version / commit / release', 'Git commit, release, or artifact version.'),
          select('reproducibility_status', 'Reproducibility status', 'Status reported or established by the review team.', [
            'Not assessed', 'Claimed by authors', 'Partially reproducible', 'Independently reproduced', 'Not reported',
          ]),
          text('evidence_quote_location', 'Evidence quote / location', 'Quote, page, repository file, or README section.'),
        ],
      },
      {
        key: 'constraints',
        name: 'Constraints',
        fields: [
          text('access_constraints', 'Access / ethical / legal constraints', 'Reasons why data, code, or materials cannot be openly shared.'),
        ],
      },
    ],
  );
}

export function listExtractionTemplatePresets(projectId: string): ExtractionTemplatePreset[] {
  return [
    buildStandardSlrPreset(projectId),
    buildMicroservicesPreset(projectId),
    buildOpenSciencePreset(projectId),
  ];
}
