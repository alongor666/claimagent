import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(import.meta.url);
// 沿用随 tsx 安装、已由锁文件固定的构建工具。
const { build, version } = createRequire(require.resolve("tsx"))("esbuild");
const entry = "src/adapters/prod/formal-health.ts";
const bundleName = "formal-health.cjs";
const allowedInputs = new Set([
  entry, "src/adapters/prod/assembly.ts", "src/adapters/prod/pii-gateway.ts",
  "src/adapters/prod/prod-clock.ts", "src/core/runtime.ts",
]);
const allowedExternals = new Set(["node:crypto", "node:http", "node:net"]);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

function assertNoDeferredLoading(path, bytes) {
  const source = ts.createSourceFile(path, bytes.toString("utf8"), ts.ScriptTarget.Latest, true);
  function check(node) {
    if (ts.isImportEqualsDeclaration(node) ||
        (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === "require")))) {
      throw new Error(`正式构件禁止延迟或运行时加载模块：${path}`);
    }
    ts.forEachChild(node, check);
  }
  check(source);
}

const commit = git("rev-parse", "HEAD");
const dirty = git("status", "--porcelain") !== "";
// 干净构建直接读取提交对象，避免并行修改或检出平台的换行转换改变实际输入。
const sourceBytes = (path) => dirty
  ? readFile(join(root, path))
  : execFileSync("git", ["show", `${commit}:${path}`], { cwd: root });
// 依赖锁为 Bun 的 bun.lock（JSONC，含尾逗号，不能用 JSON.parse）；
// 直接从文本提取 esbuild 条目版本，与运行时构建器版本核对，避免引入额外解析依赖。
const lock = await sourceBytes("bun.lock");
const lockText = lock.toString("utf8");
const esbuildEntry = /"esbuild":\s*\[\s*"esbuild@([^"@]+)"/.exec(lockText);
if (!esbuildEntry || esbuildEntry[1] !== version) {
  throw new Error("构建器版本与依赖锁不一致");
}
const sources = new Map();
for (const path of allowedInputs) {
  const contents = await sourceBytes(path);
  assertNoDeferredLoading(path, contents);
  sources.set(path, contents);
}
const { metafile, outputFiles, warnings } = await build({
  absWorkingDir: root, entryPoints: [entry], outfile: bundleName,
  bundle: true, platform: "node", format: "cjs", target: "node22",
  tsconfigRaw: { compilerOptions: {} },
  metafile: true, write: false,
  plugins: [{
    name: "formal-sources",
    setup(builder) {
      builder.onLoad({ filter: /\.ts$/ }, ({ path }) => {
        const name = relative(root, path).split(sep).join("/");
        if (!sources.has(name)) throw new Error(`正式构件含未经允许的源文件：${name}`);
        return { contents: sources.get(name), loader: "ts", resolveDir: dirname(path) };
      });
    },
  }],
});
if (warnings.length || outputFiles.length !== 1) throw new Error("正式构件必须是单一无警告的产物");
const paths = Object.keys(metafile.inputs).sort();
const output = metafile.outputs[bundleName];
if (!output || output.entryPoint !== entry || paths.some(path => !allowedInputs.has(path))) {
  throw new Error("正式构件含未经允许的入口或源文件");
}
const external = [...new Set(output.imports.map(item => item.path))].sort();
if (output.imports.some(item => !item.external || !allowedExternals.has(item.path))) {
  throw new Error("正式构件含未经允许的外部依赖");
}
const inputs = Object.fromEntries(paths.map(path => [path, sha256(sources.get(path))]));
const bundle = outputFiles[0].contents;
const lockSha256 = sha256(lock);
if (git("rev-parse", "HEAD") !== commit || sha256(await sourceBytes("bun.lock")) !== lockSha256) {
  throw new Error("构建期间源码提交或依赖锁变化");
}
const manifest = {
  commit, dirty,
  lockSha256,
  esbuild: version,
  bundle: { file: bundleName, sha256: sha256(bundle) },
  inputs, external,
};
const destination = resolve(process.argv[2] ?? join(root, "dist/formal"));
await mkdir(destination, { recursive: true });
if ((await readdir(destination)).some(name => name !== bundleName && name !== "manifest.json")) {
  throw new Error("正式构件输出目录含其他文件");
}
await writeFile(join(destination, bundleName), bundle);
await writeFile(join(destination, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
