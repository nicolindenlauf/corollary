// npm publish would keep the exports pointing at src, which isn't packed: only pnpm applies
// publishConfig.exports. This stops any other client before it publishes a broken package.
if (!process.env.npm_config_user_agent?.startsWith("pnpm/")) {
  console.error("Publish with pnpm: publishConfig switches the exports to dist, npm wouldn't.");
  process.exit(1);
}
