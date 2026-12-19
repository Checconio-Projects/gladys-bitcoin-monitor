import { readFileSync } from "node:fs";

const file = JSON.parse(
  readFileSync("gladys-assistant-integration.json", "utf8"),
);
const label = JSON.parse(process.argv[2]);
if (JSON.stringify(file) !== JSON.stringify(label)) {
  throw new Error(
    "The embedded Gladys manifest does not match the manifest file",
  );
}
