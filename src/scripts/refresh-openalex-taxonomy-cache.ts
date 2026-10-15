/**
 * Refreshes the shared OpenAlex taxonomy cache (T-05): clears all cached pages, then re-fetches the
 * domains and every domain's fields. Subfield/topic pages are cached again on demand.
 *
 * Usage: npm run refresh:openalex-taxonomy
 */
import { createLogger } from '../config/logger.js';
import { CachedOpenAlexTaxonomyService } from '../modules/picoc-wizard/openalex-taxonomy.cache.js';
import { OpenAlexTaxonomyService } from '../modules/picoc-wizard/openalex-taxonomy.service.js';

const logger = createLogger('OPENALEX_TAXONOMY');

async function main() {
  const service = new CachedOpenAlexTaxonomyService(new OpenAlexTaxonomyService());
  const result = await service.refreshStatic();
  logger.info(result, 'OpenAlex taxonomy cache refreshed');
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    logger.error({ err: error }, 'OpenAlex taxonomy cache refresh failed');
    process.exit(1);
  });
