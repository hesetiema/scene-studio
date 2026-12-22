import { z } from "zod";
import {
  AdditionalLightSchema,
  HexColorSchema,
  MaterialSchema,
  SceneObjectSchema,
  Vec3Schema,
  ViewStateSchema,
  type SceneObjectDTO,
  type Vec3,
} from "../core/document/schema";
import { applyViewPatch, type ViewPatch } from "../core/document/create";
import { SceneEditorError, SceneErrorCode } from "../core/events/errors";
import type { SceneEditor } from "./create-scene-editor";
import type { Transform } from "./runtime-contract";

export type SceneToolName =
  | "inspect_scene"
  | "add_object"
  | "remove_object"
  | "clone_object"
  | "reparent_object"
  | "set_transform"
  | "batch_transform"
  | "set_material"
  | "set_view"
  | "select_objects"
  | "undo"
  | "redo";

export interface SceneToolDefinition {
  readonly name: SceneToolName;
  readonly description: string;
  /** JSON Schema generated directly from Zod schemas (single source of truth). */
  readonly inputSchema: Record<string, unknown>;
}

export interface SceneToolCall {
  readonly name: SceneToolName | (string & {});
  readonly arguments?: Record<string, unknown>;
}

export type SceneToolResult =
  | { readonly ok: true; readonly tool: string; readonly result: unknown }
  | { readonly ok: false; readonly tool: string; readonly error: { code: string; message: string } };

export interface SceneToolTransactionResult {
  readonly ok: boolean;
  readonly failedIndex?: number;
  readonly results: SceneToolResult[];
}

export interface SceneToolExecutorOptions {
  /**
   * Optional tool allowlist (e.g. `["inspect_scene", "select_objects"]` for a
   * read-only copilot). Filters `definitions` and rejects unlisted tool calls.
   */
  allowlist?: readonly SceneToolName[];
}

export interface SceneToolExecutor {
  readonly definitions: readonly SceneToolDefinition[];
  execute(call: SceneToolCall): Promise<SceneToolResult>;
  /** Run calls sequentially without rollback (each step commits independently). */
  executeBatch(calls: readonly SceneToolCall[]): Promise<SceneToolResult[]>;
  /**
   * Run calls atomically: if any step fails, every preceding command, view and
   * selection change made inside this transaction is rolled back and history
   * metadata (redo stack, dirty flag) is restored. `undo` / `redo` are rejected
   * inside a transaction.
   */
  executeTransaction(calls: readonly SceneToolCall[]): Promise<SceneToolTransactionResult>;
}

const FiniteVec3 = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);

const InspectArgsSchema = z.strictObject({
  objectIds: z.array(z.string().min(1)).optional(),
  includeView: z.boolean().optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(500).optional(),
});

const RemoveArgsSchema = z.strictObject({
  id: z.string().min(1),
});

const CloneArgsSchema = z.strictObject({
  id: z.string().min(1),
  offset: FiniteVec3.optional(),
});

const ReparentArgsSchema = z.strictObject({
  id: z.string().min(1),
  parentId: z.string().min(1).nullable(),
});

const SetTransformArgsSchema = z.strictObject({
  id: z.string().min(1),
  position: FiniteVec3.optional(),
  rotation: FiniteVec3.optional(),
  scale: FiniteVec3.optional(),
});

const BatchTransformArgsSchema = z.strictObject({
  transforms: z.array(SetTransformArgsSchema).min(1),
});

const SetMaterialArgsSchema = z.strictObject({
  id: z.string().min(1),
  material: MaterialSchema.nullable(),
});

// Derived from the real document schemas — no second hand-maintained field
// list to drift from `ViewStateSchema` (only the top level is partial; nested
// pieces keep their own strict shapes).
const ViewPatchInputSchema = z.strictObject({
  camera: ViewStateSchema.shape.camera.partial().optional(),
  lights: z
    .strictObject({
      ambient: ViewStateSchema.shape.lights.shape.ambient.partial().optional(),
      directional: ViewStateSchema.shape.lights.shape.directional.partial().optional(),
      additional: ViewStateSchema.shape.lights.shape.additional,
    })
    .optional(),
  environment: ViewStateSchema.shape.environment.partial().optional(),
});

const SetViewArgsSchema = z.strictObject({
  view: ViewPatchInputSchema,
});

const SelectArgsSchema = z.strictObject({
  ids: z.array(z.string().min(1)),
});

const EmptyArgsSchema = z.strictObject({});

function toToolJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: "draft-7", unrepresentable: "any" }) as Record<
    string,
    unknown
  >;
  delete json.$schema;
  return json;
}

/**
 * JSON-Schema tool catalog generated directly from Zod schemas (single source
 * of truth for MCP servers and LLM function-calling APIs).
 *
 * All object mutations run through Zod validation + undoable commands.
 * `set_view` is Zod-validated via `ViewStateSchema` (persisted view, non-undoable)
 * and `select_objects` updates transient selection.
 */
export const SCENE_TOOL_DEFINITIONS: readonly SceneToolDefinition[] = [
  {
    name: "inspect_scene",
    description:
      "Read scene metadata, selection, undo/redo state, paginated objects (supports objectIds, offset, limit), and optional view state.",
    inputSchema: toToolJsonSchema(InspectArgsSchema),
  },
  {
    name: "add_object",
    description:
      "Add a validated SceneObjectDTO (primitive, mesh, group, or custom) as one undoable command. A primitive requires geometry ({ kind: box|sphere|cylinder|cone|torus|plane } plus kind-specific fields) and cannot carry assetId; a custom object requires factory (params stays opaque); a group cannot carry material.",
    inputSchema: toToolJsonSchema(SceneObjectSchema),
  },
  {
    name: "remove_object",
    description: "Remove an object and its entire subtree by id (one undoable command).",
    inputSchema: toToolJsonSchema(RemoveArgsSchema),
  },
  {
    name: "clone_object",
    description: "Deep-clone an object and its subtree with optional [x, y, z] offset (one undoable command).",
    inputSchema: toToolJsonSchema(CloneArgsSchema),
  },
  {
    name: "reparent_object",
    description: "Move an object under a new parentId (or null for scene root), rejecting cycles (one undoable command).",
    inputSchema: toToolJsonSchema(ReparentArgsSchema),
  },
  {
    name: "set_transform",
    description: "Update an object's position, rotation (Euler XYZ radians), and/or scale (one undoable command).",
    inputSchema: toToolJsonSchema(SetTransformArgsSchema),
  },
  {
    name: "batch_transform",
    description: "Atomically transform multiple objects in a single undoable BatchTransformCommand.",
    inputSchema: toToolJsonSchema(BatchTransformArgsSchema),
  },
  {
    name: "set_material",
    description: "Apply or clear (material: null) a strict PBR material override on an object (one undoable command).",
    inputSchema: toToolJsonSchema(SetMaterialArgsSchema),
  },
  {
    name: "set_view",
    description: "Validate and apply a partial ViewPatch (camera, lights, environment) to the document view (non-undoable).",
    inputSchema: toToolJsonSchema(SetViewArgsSchema),
  },
  {
    name: "select_objects",
    description: "Replace transient selection with the given object ids (empty array clears selection; non-undoable).",
    inputSchema: toToolJsonSchema(SelectArgsSchema),
  },
  {
    name: "undo",
    description: "Undo the last command on the editor history stack.",
    inputSchema: toToolJsonSchema(EmptyArgsSchema),
  },
  {
    name: "redo",
    description: "Redo the last undone command on the editor history stack.",
    inputSchema: toToolJsonSchema(EmptyArgsSchema),
  },
];

const UNDOABLE_MUTATION_TOOLS = new Set<string>([
  "add_object",
  "remove_object",
  "clone_object",
  "reparent_object",
  "set_transform",
  "batch_transform",
  "set_material",
]);

function transformOf(obj: SceneObjectDTO): Transform {
  return {
    position: [...obj.position] as Vec3,
    rotation: [...obj.rotation] as Vec3,
    scale: [...obj.scale] as Vec3,
  };
}

function classifyError(err: unknown): { code: string; message: string } {
  if (err instanceof SceneEditorError) {
    return { code: err.code, message: err.message };
  }
  if (err instanceof z.ZodError) {
    return {
      code: SceneErrorCode.Validation,
      message: err.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; "),
    };
  }
  if (err instanceof Error) {
    return { code: SceneErrorCode.Lifecycle, message: err.message };
  }
  return { code: SceneErrorCode.Lifecycle, message: String(err) };
}

/**
 * Create a structured, Zod-validated AI/Agent tool executor over any `SceneEditor`
 * (headless Node with `FakeRuntime`, or live browser `<scene-editor>`).
 *
 * Supports optional `allowlist` scoping and atomic `executeTransaction()` rollback.
 */
export function createSceneToolExecutor(
  editor: SceneEditor,
  options: SceneToolExecutorOptions = {},
): SceneToolExecutor {
  const allowed = options.allowlist ? new Set<string>(options.allowlist) : null;
  const definitions = allowed
    ? SCENE_TOOL_DEFINITIONS.filter((d) => allowed.has(d.name))
    : SCENE_TOOL_DEFINITIONS;

  async function execute(call: SceneToolCall): Promise<SceneToolResult> {
    const tool = call.name;
    if (allowed && !allowed.has(tool)) {
      return {
        ok: false,
        tool,
        error: { code: SceneErrorCode.Validation, message: `Tool not permitted by allowlist: ${tool}` },
      };
    }

    const rawArgs = call.arguments ?? {};

    try {
      switch (tool) {
        case "inspect_scene": {
          const args = InspectArgsSchema.parse(rawArgs);
          const doc = editor.getDocument();
          const filtered = args.objectIds
            ? doc.objects.filter((o) => args.objectIds!.includes(o.id))
            : doc.objects;
          const offset = args.offset ?? 0;
          const objects =
            args.limit !== undefined ? filtered.slice(offset, offset + args.limit) : filtered.slice(offset);
          const hasMore = offset + objects.length < filtered.length;
          return {
            ok: true,
            tool,
            result: {
              sceneId: doc.sceneId,
              revision: doc.revision,
              dirty: editor.dirty,
              canUndo: editor.canUndo,
              canRedo: editor.canRedo,
              selectedIds: [...editor.selectedIds],
              objectCount: doc.objects.length,
              totalMatched: filtered.length,
              offset,
              hasMore,
              objects,
              ...(args.includeView === false ? {} : { view: editor.getViewState() }),
            },
          };
        }

        case "add_object": {
          const dto = SceneObjectSchema.parse(rawArgs);
          await editor.addObject(dto);
          return { ok: true, tool, result: { id: dto.id } };
        }

        case "remove_object": {
          const { id } = RemoveArgsSchema.parse(rawArgs);
          editor.removeObject(id);
          return { ok: true, tool, result: { id } };
        }

        case "clone_object": {
          const { id, offset } = CloneArgsSchema.parse(rawArgs);
          const cloneId = await editor.cloneObject(id, offset ? { offset } : undefined);
          return { ok: true, tool, result: { sourceId: id, cloneId } };
        }

        case "reparent_object": {
          const { id, parentId } = ReparentArgsSchema.parse(rawArgs);
          editor.reparent(id, parentId ?? undefined);
          return { ok: true, tool, result: { id, parentId } };
        }

        case "set_transform": {
          const args = SetTransformArgsSchema.parse(rawArgs);
          const doc = editor.getDocument();
          const target = doc.objects.find((o) => o.id === args.id);
          if (!target) {
            throw new SceneEditorError(SceneErrorCode.Validation, `Object not found: ${args.id}`);
          }
          const from = transformOf(target);
          const to: Transform = {
            position: args.position ?? from.position,
            rotation: args.rotation ?? from.rotation,
            scale: args.scale ?? from.scale,
          };
          editor.applyTransform(args.id, from, to);
          return { ok: true, tool, result: { id: args.id, transform: to } };
        }

        case "batch_transform": {
          const { transforms } = BatchTransformArgsSchema.parse(rawArgs);
          const doc = editor.getDocument();
          const byId = new Map(doc.objects.map((o) => [o.id, o]));
          const entries = transforms.map((item) => {
            const target = byId.get(item.id);
            if (!target) {
              throw new SceneEditorError(
                SceneErrorCode.Validation,
                `Object not found: ${item.id}`,
              );
            }
            const from = transformOf(target);
            const to: Transform = {
              position: item.position ?? from.position,
              rotation: item.rotation ?? from.rotation,
              scale: item.scale ?? from.scale,
            };
            return { id: item.id, from, to };
          });
          editor.applyBatchTransform(entries);
          return {
            ok: true,
            tool,
            result: { count: entries.length, ids: entries.map((e) => e.id) },
          };
        }

        case "set_material": {
          const { id, material } = SetMaterialArgsSchema.parse(rawArgs);
          editor.setMaterial(id, material ?? undefined);
          return { ok: true, tool, result: { id, material } };
        }

        case "set_view": {
          const { view } = SetViewArgsSchema.parse(rawArgs);
          const merged = applyViewPatch(editor.getViewState(), view as ViewPatch);
          // Validate the full resulting ViewState before committing to the document.
          const validated = ViewStateSchema.parse(merged);
          editor.setViewState(validated);
          return { ok: true, tool, result: { view: validated } };
        }

        case "select_objects": {
          const { ids } = SelectArgsSchema.parse(rawArgs);
          editor.select(ids);
          return { ok: true, tool, result: { selectedIds: [...editor.selectedIds] } };
        }

        case "undo": {
          EmptyArgsSchema.parse(rawArgs);
          const applied = editor.undo();
          return {
            ok: true,
            tool,
            result: { applied, canUndo: editor.canUndo, canRedo: editor.canRedo },
          };
        }

        case "redo": {
          EmptyArgsSchema.parse(rawArgs);
          const applied = editor.redo();
          return {
            ok: true,
            tool,
            result: { applied, canUndo: editor.canUndo, canRedo: editor.canRedo },
          };
        }

        default:
          return {
            ok: false,
            tool,
            error: { code: SceneErrorCode.Validation, message: `Unknown scene tool: ${tool}` },
          };
      }
    } catch (err) {
      return { ok: false, tool, error: classifyError(err) };
    }
  }

  return {
    definitions,
    execute,
    async executeBatch(calls: readonly SceneToolCall[]): Promise<SceneToolResult[]> {
      const results: SceneToolResult[] = [];
      for (const call of calls) {
        results.push(await execute(call));
      }
      return results;
    },
    async executeTransaction(calls: readonly SceneToolCall[]): Promise<SceneToolTransactionResult> {
      const results: SceneToolResult[] = [];
      let failedIndex: number | undefined;

      await editor.runInTransaction(async (tx) => {
        for (let i = 0; i < calls.length; i += 1) {
          const call = calls[i]!;
          if (call.name === "undo" || call.name === "redo") {
            results.push({
              ok: false,
              tool: call.name,
              error: {
                code: SceneErrorCode.Validation,
                message: `Tool "${call.name}" is not allowed inside a transaction`,
              },
            });
            failedIndex = i;
            tx.rollback();
            return;
          }
          const res = await execute(call);
          results.push(res);
          if (!res.ok) {
            failedIndex = i;
            tx.rollback();
            return;
          }
        }
      });

      if (failedIndex !== undefined) {
        return { ok: false, failedIndex, results };
      }
      return { ok: true, results };
    },
  };
}
