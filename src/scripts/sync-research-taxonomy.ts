import { createLogger } from '../config/logger.js';
import { synchronizeResearchTaxonomy } from '../modules/research-repository/research-taxonomy-sync.js';

const logger = createLogger('RESEARCH_TAXONOMY_SYNC');

synchronizeResearchTaxonomy((phase, counts) => logger.info({ phase, ...counts }, 'OpenAlex taxonomy sync progress'))
  .then((result) => {
    logger.info(result, 'Repository OpenAlex taxonomy synchronized');
    process.exit(0);
  })
  .catch((error: unknown) => {
    logger.error({ err: error }, 'Repository OpenAlex taxonomy synchronization failed');
    process.exit(1);
  });
