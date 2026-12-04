import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from 'pino';
import { instrumentTool } from '../logging';
import { EXPLAIN_CONCEPT_DESCRIPTION, explainConcept, explainConceptInput } from './explain-concept';
import { FIND_AUTHORITY_DESCRIPTION, findAuthority, findAuthorityInput } from './find-authority';
import { GET_GUIDE_DESCRIPTION, getGuide, getGuideInput } from './get-guide';
import { GET_STEP_DESCRIPTION, getStep, getStepInput } from './get-step';
import { LIST_COUNTRIES_DESCRIPTION, listCountries, listCountriesInput } from './list-countries';
import { SEARCH_KNOWLEDGE_DESCRIPTION, searchKnowledge, searchKnowledgeInput } from './search-knowledge';
import { jsonResult, READ_ONLY, type ToolDeps } from './shared';

export type { ToolDeps } from './shared';

const found = (r: { found: boolean }) => (r.found ? 1 : 0);

/**
 * The six tools (#23). All read-only: there is no write client to call, the
 * credentials cannot write, and every tool is annotated `readOnlyHint`.
 *
 * Each handler goes through `instrumentTool`, which logs tool name, status,
 * hit count and latency — never the arguments, which are the user's words (#29).
 */
export function registerTools(server: McpServer, deps: ToolDeps, logger: Logger): void {
  const search = instrumentTool(logger, 'search_knowledge', (a: Parameters<typeof searchKnowledge>[1]) => searchKnowledge(deps, a), (r) => r.official.length + r.community.length);
  server.registerTool(
    'search_knowledge',
    { title: 'Search the knowledge base', description: SEARCH_KNOWLEDGE_DESCRIPTION, inputSchema: searchKnowledgeInput, annotations: READ_ONLY },
    async (args) => jsonResult(await search(args)),
  );

  const guide = instrumentTool(logger, 'get_guide', (a: Parameters<typeof getGuide>[1]) => getGuide(deps, a), found);
  server.registerTool(
    'get_guide',
    { title: 'Get a step-by-step guide', description: GET_GUIDE_DESCRIPTION, inputSchema: getGuideInput, annotations: READ_ONLY },
    async (args) => jsonResult(await guide(args)),
  );

  const step = instrumentTool(logger, 'get_step', (a: Parameters<typeof getStep>[1]) => getStep(deps, a), found);
  server.registerTool(
    'get_step',
    { title: 'Get one guide step', description: GET_STEP_DESCRIPTION, inputSchema: getStepInput, annotations: READ_ONLY },
    async (args) => jsonResult(await step(args)),
  );

  const concept = instrumentTool(logger, 'explain_concept', (a: Parameters<typeof explainConcept>[1]) => explainConcept(deps, a), found);
  server.registerTool(
    'explain_concept',
    { title: 'Explain a term', description: EXPLAIN_CONCEPT_DESCRIPTION, inputSchema: explainConceptInput, annotations: READ_ONLY },
    async (args) => jsonResult(await concept(args)),
  );

  const authority = instrumentTool(logger, 'find_authority', (a: Parameters<typeof findAuthority>[1]) => findAuthority(deps, a), (r) => r.authorities.length);
  server.registerTool(
    'find_authority',
    { title: 'Find an authority', description: FIND_AUTHORITY_DESCRIPTION, inputSchema: findAuthorityInput, annotations: READ_ONLY },
    async (args) => jsonResult(await authority(args)),
  );

  const countries = instrumentTool(logger, 'list_countries', (a: Parameters<typeof listCountries>[1]) => listCountries(deps, a), (r) => r.countries.length);
  server.registerTool(
    'list_countries',
    { title: 'List covered countries', description: LIST_COUNTRIES_DESCRIPTION, inputSchema: listCountriesInput, annotations: READ_ONLY },
    async (args) => jsonResult(await countries(args)),
  );
}
