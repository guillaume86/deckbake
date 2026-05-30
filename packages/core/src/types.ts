// Plugin contract for deckbake.
//
// This file is the canonical type sketch — every architectural decision in
// CLAUDE.md must be expressible here without contortion. A worked example
// lives in
// ./__pressure_test__/example.ts; if a future change to this file forces
// the example to twist into shape, treat it as a smell.
//
// Open questions (also tracked in CLAUDE.md):
//   - ServiceRegistry typing: name-string-keyed today; promote to phantom-
//     typed once a second consumer needs cross-package safety.
//   - ctx.state conventions: define when a second plugin needs to share state.

// ---------------------------------------------------------------------------
// Deck + recipe shape
// ---------------------------------------------------------------------------

export interface Recipe {
  readonly kind: string;
  readonly options: Readonly<Record<string, unknown>>;
  readonly artifact?: string;
}

export interface Slide {
  readonly index: number;
  readonly title: string;
  readonly hidden: boolean;
  readonly recipe: Recipe | null;
  // Raw per-slide frontmatter with the `recipe` key removed. Plugins read
  // this to validate cross-cutting deck conventions (e.g. asciinema
  // checks `clicks:` against the recorded marker count). Read-only — the
  // parser populates it once.
  readonly frontmatter: Readonly<Record<string, unknown>>;
}

export interface Deck {
  readonly name: string;
  readonly path: string;
  readonly dir: string;
  readonly publicDir: string;
  readonly outDir: string;
  readonly slides: readonly Slide[];
  readonly headmatter: Readonly<Record<string, unknown>>;
}

// ---------------------------------------------------------------------------
// Exec + services — the seam between recipe plugins and drivers.
// Drivers register service handles in buildStart; recipe plugins consume
// them by name via the `via:` option, never by importing a driver package.
// ---------------------------------------------------------------------------

export interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export interface ExecOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly stdin?: string | Uint8Array;
  readonly via?: string;
  readonly allowNonZero?: boolean;
  // Fires once per stdout line as it arrives (line-buffered). Callers
  // typically funnel selected lines into `ctx.task?.detail(...)` so the
  // recipe row reflects the running child's progress instead of
  // appearing silent. Lines lose their trailing `\n`. If a chunk
  // straddles a newline, the partial tail is buffered until the next
  // chunk completes the line.
  readonly onStdout?: (line: string) => void;
}

// Non-zero exit codes throw (ExecError, with stdout/stderr/exitCode/cmd).
// Drivers must enforce this; recipe plugins can let the throw bubble up to
// the runtime, which marks the recipe failed. Pass `allowNonZero: true` if
// you need to inspect a non-zero result (e.g. probing for tool availability).
export type ExecFn = (
  cmd: readonly string[],
  opts?: ExecOptions,
) => Promise<ExecResult>;

export class ExecError extends Error {
  override readonly name = 'ExecError';
  readonly cmd: readonly string[];
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;

  constructor(cmd: readonly string[], result: ExecResult) {
    super(
      `command failed with exit ${result.exitCode}: ${cmd.join(' ')}${formatStream('stderr', result.stderr)}${formatStream('stdout', result.stdout)}`,
    );
    this.cmd = cmd;
    this.stdout = result.stdout;
    this.stderr = result.stderr;
    this.exitCode = result.exitCode;
  }
}

// Tail of each captured stream, kept large enough to fit a Playwright
// test-failure summary (file + locator + step name + a few lines of
// context). Older runtimes truncated stderr to 500 chars and dropped
// stdout entirely, which hid the line you actually wanted.
const STREAM_TAIL_CHARS = 4000;
function formatStream(name: 'stderr' | 'stdout', s: string): string {
  const trimmed = s.trim();
  if (!trimmed) return '';
  const tail =
    trimmed.length > STREAM_TAIL_CHARS
      ? `…(truncated, ${trimmed.length - STREAM_TAIL_CHARS} earlier chars omitted)\n${trimmed.slice(-STREAM_TAIL_CHARS)}`
      : trimmed;
  return `\n  ${name}: ${tail}`;
}

export interface InteractiveShellOptions {
  readonly env?: Readonly<Record<string, string>>;
  readonly args: readonly string[];
}

export interface InteractiveShellSpec {
  // argv for spawnPty / child_process.spawn — already includes any
  // service-side wrapper (e.g. `docker compose ... exec -it -e K=V <svc>`).
  readonly cmd: readonly string[];
  // env to pass to the PTY itself. driver-compose returns undefined here
  // because the env is already baked into `cmd` as `-e` flags; driver-local
  // returns the env so the host-spawned PTY inherits it.
  readonly env?: Readonly<Record<string, string>>;
}

export interface WriteTextOptions {
  // Suffix appended to the generated filename so the rcfile lands with a
  // recognisable extension (e.g. `.bashrc`). Not load-bearing.
  readonly suffix?: string;
}

export interface WrittenText {
  // The path the in-service shell will read the file from. For
  // driver-compose this is a path inside the container; for driver-local
  // it's a host path.
  readonly path: string;
  cleanup(): Promise<void>;
}

export interface ServiceHandle {
  readonly driver: string;
  readonly name: string;
  readonly exec?: ExecFn;
  // Build the argv (+ optional env) for a TTY-attached interactive shell
  // dispatched through this service. driver-compose returns the full
  // `docker compose ... exec -it -e K=V <svc> <args>` form; driver-local
  // returns the args verbatim with env passed through to the host PTY.
  // Recipe plugins (e.g. recipe-asciinema's pty driver) call this and
  // spread the result into spawnPty.
  interactiveShell?(opts: InteractiveShellOptions): InteractiveShellSpec;
  // Place text content inside the service at a path the in-service shell
  // can read. driver-compose stages on the host then `docker compose cp`s
  // into the container (no in-container shell/coreutils required — works
  // on distroless); driver-local writes to host tmp and returns the host
  // path. Recipe plugins use this to ship rcfiles, small fixtures, etc.,
  // without the consumer baking them into the image. Optional and
  // feature-detected (`if (service.writeText)`), so it stays out of the
  // capability vocabulary — every driver happens to provide it today, but a
  // recipe that needs it must degrade gracefully when it's absent.
  writeText?(content: string, opts?: WriteTextOptions): Promise<WrittenText>;
  readonly [key: string]: unknown;
}

export interface ServiceRegistry {
  set(ref: string, handle: ServiceHandle): void;
  get(ref: string): ServiceHandle | undefined;
  require(ref: string): ServiceHandle;
  list(): readonly string[];
}

// ---------------------------------------------------------------------------
// Pipeline context — passed to every plugin hook
// ---------------------------------------------------------------------------

export interface Logger {
  step(msg: string): void;
  info(msg: string): void;
  // Indented "  ✓ <msg>" sub-line (green glyph in TTY mode). Used by
  // scaffold commands under a `section()` header to mark each
  // completed sub-action.
  success(msg: string): void;
  // Indented "  ⚠ <msg>" sub-line (yellow glyph). Same usage pattern
  // as `success()` but signals a notice the user might want to act on
  // (existing file left untouched, auto-add recursion fired, etc.).
  notice(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
  // Heading-style divider, e.g. "── Spinning up compose stack ──".
  section(title: string): void;
  // Begins a task whose status (in-progress → succeed/fail) is rendered
  // inline. In TTY mode a Braille spinner ticks and the row updates in
  // place; in non-TTY mode a single line is emitted on start and another
  // on completion. See [[TaskHandle]] for the returned controls.
  startTask(opts: TaskOptions): TaskHandle;
}

export interface TaskOptions {
  // Human-readable label rendered to the right of the spinner / glyph.
  readonly label: string;
  // 1-based position in a sequence, surfaced as `[index/total]`.
  // Both must be present to render the counter prefix; omit either to
  // render the task without a counter.
  readonly index?: number;
  readonly total?: number;
  // Right-aligned tag (e.g. recipe kind) rendered before the elapsed
  // time. Omit to skip the tag column.
  readonly kind?: string;
}

export interface TaskHandle {
  // Replace the label mid-task (e.g. surface a sub-step) without
  // resetting the elapsed-time counter.
  update(label?: string): void;
  // Surface a sub-step under the spinner row. In TTY mode the sub-line
  // is rendered indented under the parent and overwritten on each
  // call; in non-TTY mode each call emits a discrete `[x/y]   › <line>`
  // entry. Recipe authors call this from inside long-running
  // `record()` blocks to give the user something to watch — `> git switch
  // master` from an asciinema tape, `Running 1 test...` from
  // playwright-bdd, `mssql Healthy` from a compose up wait.
  detail(line: string): void;
  // Mark the task done. Optional label override for the final line.
  succeed(label?: string): void;
  // Mark the task failed. The optional error is rendered indented under
  // the failing row in red; without one, only the row glyph + label
  // change.
  fail(label?: string, err?: Error): void;
}

// Cross-cutting CLI flags that need to flow into plugin hooks. Keep this
// surface minimal — driver-specific knobs belong in factory options, and
// plugin-to-plugin state still flows through `ctx.state`.
export interface RunOptions {
  readonly execute: boolean;
  readonly keepUp: boolean;
  readonly failFast: boolean;
}

export interface PipelineContext {
  readonly deck: Deck;
  readonly state: Map<string, unknown>;
  readonly services: ServiceRegistry;
  readonly logger: Logger;
  readonly exec: ExecFn;
  readonly runOptions: RunOptions;
  // The current recipe's task handle, set by the runtime around each
  // `record()` call. Recipes use this to surface in-progress details
  // (`ctx.task?.detail('› running step X')`). Undefined outside of a
  // recipe scope (e.g. during configResolved / buildStart) where there
  // is no per-recipe row to attach detail lines to.
  readonly task?: TaskHandle;
  // The slide that owns the current `record()` call, set alongside `task`
  // by `withSlide`. Plugins use this to read cross-cutting frontmatter
  // (e.g. `slide.frontmatter['clicks']`). Undefined outside a recipe
  // scope, same as `task`.
  readonly slide?: Slide;
  // Each plugin passes its own {subdir, ext} — core has no kind registry.
  resolveArtifact(recipe: Recipe, defaults: ArtifactDefaults): string;
  // Guarantees the artifact's parent dir exists on the host before the
  // plugin writes (or the runner inside a container writes through a bind
  // mount). Some recorders silently exit 0 if the dir is missing; plugins
  // call this once after resolveArtifact and before exec.
  mkdirArtifactParent(artifactPath: string): Promise<void>;
}

export interface ArtifactDefaults {
  readonly subdir: string;
  readonly ext: string;
}

// ---------------------------------------------------------------------------
// Plugin contract — one shape for recipe plugins and drivers.
// A plugin is a "recipe plugin" iff it declares `kind` and `record`.
// Anything else (drivers, observers, telemetry) implements only lifecycle.
// ---------------------------------------------------------------------------

export interface RecipeResult {
  readonly artifact: string;
  readonly bytes: number;
  readonly durationMs: number;
  readonly extra?: Readonly<Record<string, unknown>>;
}

export interface BuildSummary {
  readonly recorded: number;
  readonly skipped: number;
  readonly failed: number;
  readonly totalMs: number;
  readonly perKind: Readonly<
    Record<
      string,
      { count: number; ms: number; failed: number; skipped: number }
    >
  >;
}

// Capability declarations bind drivers and recipes. Drivers `provides` a
// set of named capabilities (e.g. 'exec', 'interactive-shell'); recipes
// `requires` the capabilities they need. The runtime checks at the
// configResolved boundary that every requirement is satisfied.
//
// The capability vocabulary is intentionally small (today: 'exec',
// 'interactive-shell', 'compose-overrides'). New strings emerge only when
// a real recipe needs one.
export interface CapabilityDeclaration {
  readonly provides?: readonly string[];
  readonly requires?: readonly string[];
}

export interface DeckbakePlugin {
  readonly name: string;

  // -- capability declaration (validated at configResolved) ------------------
  readonly capabilities?: CapabilityDeclaration;

  // -- recipe-plugin members ------------------------------------------------
  readonly kind?: string;
  validate?(recipe: Recipe, ctx: PipelineContext): readonly string[];
  record?(ctx: PipelineContext, recipe: Recipe): Promise<RecipeResult>;

  // -- lifecycle hooks (any plugin can use any of these) --------------------
  configResolved?(ctx: PipelineContext): void | Promise<void>;
  buildStart?(ctx: PipelineContext): void | Promise<void>;
  recipeStart?(ctx: PipelineContext, recipe: Recipe): void | Promise<void>;
  recipeEnd?(
    ctx: PipelineContext,
    recipe: Recipe,
    result: RecipeResult | Error,
  ): void | Promise<void>;
  buildEnd?(ctx: PipelineContext, summary: BuildSummary): void | Promise<void>;
}

// ---------------------------------------------------------------------------
// Config + defineConfig
// ---------------------------------------------------------------------------

export interface DeckbakeConfig {
  readonly deck?: string;
  readonly outDir?: string;
  readonly plugins: readonly DeckbakePlugin[];
}

export type DeckbakeConfigInput =
  | DeckbakeConfig
  | (() => DeckbakeConfig | Promise<DeckbakeConfig>);

export function defineConfig(input: DeckbakeConfigInput): DeckbakeConfigInput {
  return input;
}
