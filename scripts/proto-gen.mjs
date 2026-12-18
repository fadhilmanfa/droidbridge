#!/usr/bin/env node
/**
 * Generate TypeScript types (openapi-typescript) dan DTO Kotlin
 * (kotlinx.serialization) dari shared/protocol/openapi.yaml.
 *
 * Usage:
 *   node scripts/proto-gen.mjs          # tulis file hasil generate
 *   node scripts/proto-gen.mjs --check  # gagal jika file tidak sinkron
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import openapiTS, { astToString } from 'openapi-typescript';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const checkMode = process.argv.includes('--check');
const specPath = resolve(rootDir, 'shared/protocol/openapi.yaml');
const configPath = resolve(rootDir, 'shared/protocol/generator-config.yaml');

const specText = readFileSync(specPath, 'utf8');
let spec;
try {
  spec = YAML.parse(specText);
} catch (err) {
  console.error('Gagal parse openapi.yaml:', err.message);
  process.exit(1);
}

const config = YAML.parse(readFileSync(configPath, 'utf8'));
const tsOutPath = resolve(rootDir, config.typescript.output);
const kotlinOutPath = resolve(rootDir, config.kotlin.output);

// ---------------------------------------------------------------------------
// 1. TypeScript
// ---------------------------------------------------------------------------
const tsHeader = '// GENERATED — jangan edit manual. Jalankan: pnpm proto:gen\n/* eslint-disable */\n';
async function generateTs() {
  const ast = await openapiTS(spec, { alphabetize: false });
  return tsHeader + astToString(ast);
}

// ---------------------------------------------------------------------------
// 2. Kotlin DTO generator (subset OpenAPI yang dipakai kontrak ini)
// ---------------------------------------------------------------------------
function pascalCase(value) {
  return value
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
}

function enumCase(value) {
  let out = String(value)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .toUpperCase();
  if (/^[0-9]/.test(out)) out = `V_${out}`;
  return out;
}

const KT_KEYWORDS = new Set([
  'as', 'break', 'class', 'continue', 'do', 'else', 'false', 'for', 'fun', 'if', 'in',
  'interface', 'is', 'null', 'object', 'package', 'return', 'super', 'this', 'throw',
  'true', 'try', 'typealias', 'typeof', 'val', 'var', 'when', 'while',
]);

function safeKotlinName(name) {
  return KT_KEYWORDS.has(name) ? `${name}_` : name;
}

function refName(ref) {
  const parts = ref.split('/');
  return parts[parts.length - 1];
}

function primitiveKotlin(typeName, format) {
  switch (typeName) {
    case 'string':
      return 'String';
    case 'integer':
      return format === 'int64' ? 'Long' : 'Int';
    case 'number':
      return format === 'float' || format === 'double' ? 'Double' : 'Double';
    case 'boolean':
      return 'Boolean';
    default:
      throw new Error(`Tipe primitif tidak didukung: ${typeName}`);
  }
}

/** @returns {{ type: string, nullable: boolean }} */
function resolveKotlinType(prop) {
  if (!prop) return { type: 'String', nullable: true };
  if (prop.$ref) {
    const name = refName(prop.$ref);
    const nullable = prop.nullable === true;
    return { type: name, nullable };
  }
  if (Array.isArray(prop.type)) {
    const nullable = prop.type.includes('null');
    const nonNull = prop.type.filter((t) => t !== 'null');
    if (nonNull.length === 1 && nonNull[0] === 'array') {
      const item = resolveKotlinType(prop.items);
      const itemType = item.nullable ? `${item.type}?` : item.type;
      return { type: `List<${itemType}>`, nullable };
    }
    if (nonNull.length === 1) {
      return { type: primitiveKotlin(nonNull[0], prop.format), nullable };
    }
    throw new Error(`Union type tidak didukung: ${JSON.stringify(prop)}`);
  }
  if (prop.type === 'array') {
    const item = resolveKotlinType(prop.items);
    const itemType = item.nullable ? `${item.type}?` : item.type;
    return { type: `List<${itemType}>`, nullable: false };
  }
  if (prop.enum) {
    // Enum inline → dibuat sebagai String agar aman; kontrak memakai $ref untuk enum.
    return { type: 'String', nullable: prop.nullable === true };
  }
  return { type: primitiveKotlin(prop.type, prop.format), nullable: prop.nullable === true };
}

function generateKotlin() {
  const schemas = spec.components?.schemas ?? {};
  const lines = [];
  lines.push(`package ${config.kotlin.package}`);
  lines.push('');
  lines.push('import kotlinx.serialization.SerialName');
  lines.push('import kotlinx.serialization.Serializable');
  lines.push('');

  for (const [name, schema] of Object.entries(schemas)) {
    const className = pascalCase(name);

    if (schema.type === 'string' && Array.isArray(schema.enum)) {
      lines.push('@Serializable');
      lines.push(`enum class ${className} {`);
      schema.enum.forEach((value, index) => {
        const serial = String(value);
        lines.push(`    @SerialName(${JSON.stringify(serial)}) ${enumCase(serial)}${index < schema.enum.length - 1 ? ',' : ''}`);
      });
      lines.push('}');
      lines.push('');
      continue;
    }

    if (schema.type === 'object' && schema.properties) {
      const required = new Set(schema.required ?? []);
      lines.push('@Serializable');
      lines.push(`data class ${className}(`);
      const entries = Object.entries(schema.properties);
      entries.forEach(([propName, prop], index) => {
        const { type, nullable } = resolveKotlinType(prop);
        const isRequired = required.has(propName);
        const isNullable = nullable || !isRequired;
        const ktName = safeKotlinName(propName);
        const ktType = isNullable ? `${type}?` : type;
        const defaultClause = isNullable ? ' = null' : '';
        const serialName = propName !== ktName ? `@SerialName(${JSON.stringify(propName)}) ` : '';
        const comma = index < entries.length - 1 ? ',' : '';
        lines.push(`    ${serialName}val ${ktName}: ${ktType}${defaultClause}${comma}`);
      });
      lines.push(')');
      lines.push('');
      continue;
    }

    console.warn(`Lewati schema ${name}: tipe tidak didukung generator`);
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 3. Tulis / cek
// ---------------------------------------------------------------------------
const kotlinHeader = `// ${config.kotlin.generatedHeader ?? 'GENERATED — jangan edit manual.'}\n`;
const outputs = [
  { path: tsOutPath, content: await generateTs() },
  { path: kotlinOutPath, content: kotlinHeader + generateKotlin() },
];

let stale = false;
for (const out of outputs) {
  const existing = existsSync(out.path) ? readFileSync(out.path, 'utf8') : null;
  if (existing === out.content) {
    console.log(`OK        ${out.path.replace(rootDir + '\\', '').replace(rootDir + '/', '')}`);
    continue;
  }
  if (checkMode) {
    stale = true;
    console.error(`DRIFT     ${out.path}`);
  } else {
    mkdirSync(dirname(out.path), { recursive: true });
    writeFileSync(out.path, out.content, 'utf8');
    console.log(`GENERATED ${out.path}`);
  }
}

if (checkMode && stale) {
  console.error('\nGenerated code tidak sinkron dengan openapi.yaml. Jalankan: pnpm proto:gen');
  process.exit(1);
}
