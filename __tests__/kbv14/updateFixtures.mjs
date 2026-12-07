// Rewrites __tests__/fixtures/kbv-1.4/*.json after an intended change of the generated bundles:
//   npm run update-fixtures
// Afterwards run the backend test FrontendBundlesKbv14ValidationTest, it validates these files
// against the KBV 1.4 profiles.
import fs from "node:fs";
import { generateBundles } from "./generateBundles.mjs";

const directory = new URL("../fixtures/kbv-1.4/", import.meta.url);
fs.mkdirSync(directory, { recursive: true });
for (const [type, bundle] of Object.entries(generateBundles())) {
  fs.writeFileSync(new URL(`${type}.json`, directory), JSON.stringify(bundle, null, 2) + "\n");
}
