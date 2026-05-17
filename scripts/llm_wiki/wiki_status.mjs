#!/usr/bin/env node
import { hashWikiSource, initWiki, lintWiki, wikiStatus } from "../../services/llm_wiki/wiki_tools_v1.mjs";

const action = process.argv[2] || "status";

if (action === "init") {
  console.log(JSON.stringify(await initWiki(), null, 2));
} else if (action === "lint") {
  const result = await lintWiki();
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
} else if (action === "status") {
  console.log(JSON.stringify(await wikiStatus(), null, 2));
} else if (action === "hash") {
  const path = process.argv[3];
  if (!path) {
    console.error("Usage: node scripts/llm_wiki/wiki_status.mjs hash <source>");
    process.exit(2);
  }
  console.log(JSON.stringify(await hashWikiSource(path), null, 2));
} else {
  console.error("Usage: node scripts/llm_wiki/wiki_status.mjs [status|init|lint|hash <source>]");
  process.exit(2);
}
