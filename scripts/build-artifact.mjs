import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertConnectorManifestSafety,
  assertConnectorPersistenceContract,
  assertSupportedConnectorContractVersion,
  desktopCodeConnectorSchema,
  toConnectorDescriptor,
} from "@bitsentry/connector-sdk";
import * as esbuild from "esbuild";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const buildDir = path.join(rootDir, "build");

function validateConnectorModule(rawConnector, expectedVersion) {
  const connector = desktopCodeConnectorSchema.parse(rawConnector);
  if (connector.version !== expectedVersion) {
    throw new Error("Connector and package versions differ");
  }
  assertConnectorPersistenceContract(connector);
  const descriptor = toConnectorDescriptor(connector);
  assertSupportedConnectorContractVersion(descriptor);
  assertConnectorManifestSafety(descriptor);
  for (const verb of ["create", "get", "update", "delete"]) {
    if (!connector.actions.some((action) => action.id.startsWith(`${verb}_`))) {
      throw new Error(`Missing CRUD action: ${verb}`);
    }
  }
  return { connector, descriptor };
}

const metadata = JSON.parse(
  await readFile(path.join(rootDir, "package.json"), "utf8"),
);
const distModule = require(path.join(rootDir, "dist", "connector.js"));
const { connector, descriptor } = validateConnectorModule(
  distModule.connector,
  metadata.version,
);

const artifactName = `${connector.id}.connector.js`;
const artifactPath = path.join(buildDir, artifactName);
await mkdir(buildDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(rootDir, "src", "connector.ts")],
  outfile: artifactPath,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: ["node22"],
  sourcemap: false,
  legalComments: "none",
  logLevel: "silent",
});

const bundledModule = require(artifactPath);
validateConnectorModule(bundledModule.connector, metadata.version);

const artifact = await readFile(artifactPath);
await writeFile(
  path.join(buildDir, "descriptor.json"),
  `${JSON.stringify(descriptor, null, 2)}\n`,
);
await writeFile(
  path.join(buildDir, "index.yaml"),
  `connectors:\n  ${connector.id}:\n    description: ${JSON.stringify(connector.description)}\n    artifactUrl: "./${artifactName}"\n`,
);
await writeFile(
  path.join(buildDir, "checksums.sha256"),
  `${createHash("sha256").update(artifact).digest("hex")}  ${artifactName}\n`,
);
process.stdout.write(
  `Validated SDK contract and built build/${artifactName}\n`,
);
