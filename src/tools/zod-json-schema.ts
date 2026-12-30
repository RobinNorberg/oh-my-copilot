/**
 * Zod to JSON Schema conversion for tool input schemas. The SDK tool format
 * (src/tools/index.ts) and the standalone MCP ListTools payload
 * (src/mcp/tool-registry.ts) both use this converter.
 */

import { z } from 'zod';

function zodTypeToJsonSchema(zodType: z.ZodTypeAny): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  if (!zodType || !zodType.def) {
    return { type: 'string' };
  }

  // `.optional()` / `.default()` are usually applied before `.describe()`, so the
  // description lives on the wrapper. Carry it onto the unwrapped schema instead
  // of dropping the parameter documentation MCP clients render.
  if (zodType instanceof z.ZodOptional) {
    const inner = zodTypeToJsonSchema(zodType.unwrap() as z.ZodTypeAny);
    if (zodType.description) inner.description = zodType.description;
    return inner;
  }

  if (zodType instanceof z.ZodDefault) {
    const inner = zodTypeToJsonSchema(zodType.unwrap() as z.ZodTypeAny);
    inner.default = zodType.def.defaultValue;
    if (zodType.description) inner.description = zodType.description;
    return inner;
  }

  const description = zodType.description;
  if (description) {
    result.description = description;
  }

  if (zodType instanceof z.ZodUnknown) {
    // A schema without validation keywords accepts any JSON value.
    return result;
  }

  if (zodType instanceof z.ZodString) {
    result.type = 'string';
  } else if (zodType instanceof z.ZodNumber) {
    result.type = zodType.isInt ? 'integer' : 'number';
  } else if (zodType instanceof z.ZodBoolean) {
    result.type = 'boolean';
  } else if (zodType instanceof z.ZodArray) {
    result.type = 'array';
    result.items = zodType.element ? zodTypeToJsonSchema(zodType.element as z.ZodTypeAny) : { type: 'string' };
  } else if (zodType instanceof z.ZodEnum) {
    result.type = 'string';
    result.enum = zodType.options;
  } else if (zodType instanceof z.ZodObject) {
    return zodToJsonSchema(zodType.shape);
  } else if (zodType instanceof z.ZodRecord) {
    result.type = 'object';
    if (zodType.def.valueType) {
      result.additionalProperties = zodTypeToJsonSchema(zodType.def.valueType as z.ZodTypeAny);
    }
  } else {
    result.type = 'string';
  }

  return result;
}

export function zodToJsonSchema(schema: z.ZodRawShape | z.ZodObject<z.ZodRawShape>): {
  type: 'object';
  properties: Record<string, unknown>;
  required: string[];
} {
  const rawShape = schema instanceof z.ZodObject ? schema.shape : schema;

  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const [key, value] of Object.entries(rawShape)) {
    const zodType = value as z.ZodTypeAny;
    properties[key] = zodTypeToJsonSchema(zodType);

    const isOptional =
      zodType && typeof zodType.isOptional === 'function' && zodType.isOptional();
    if (!isOptional) {
      required.push(key);
    }
  }

  return { type: 'object', properties, required };
}
