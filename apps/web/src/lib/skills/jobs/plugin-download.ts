/** Plugins spec, Plugin Zip Layout: version detail, the uploadable plugin zip and the share zip. */
import { strToU8, zipSync, type Zippable, type ZippableFile } from "fflate";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { checkSkillPath } from "../format";
import { JOB_LIMITS } from "../limits";
import { isValidSkillName } from "../names";
import { renderPluginReadme, renderSkillsReadme, SKILLS_PACKAGE_FILES } from "../pack-docs";
import { cleanAgentSetup, fallbackAgentSetup, type AgentSetup } from "./agent-setup";
import { PackTooLargeError } from "../zip";
import { AssetMissingError, JobNotFoundError, VersionNotFoundError } from "./errors";
import { MANIFEST_PATH } from "./plugin";
import type { PluginVersionDetail } from "./types";
import { loadJobFileBytes } from "./storage";

const StoredFiles = z.array(z.object({ path: z.string(), content: z.string() }));
const StoredSkills = z.array(
  z.object({ name: z.string(), role: z.enum(["MAIN", "SUB"]), label: z.string(), purpose: z.string(), description: z.string(), files: StoredFiles }),
);
const StoredAssets = z.array(z.object({ fileId: z.string(), skill: z.string(), path: z.string(), fileName: z.string(), bytes: z.number().int().nonnegative() }));
const Manifest = z.object({ name: z.string(), displayName: z.string(), version: z.string(), description: z.string(), author: z.object({ name: z.string() }) });

export type PluginVersionRow = {
  version: number;
  name: string;
  displayName: string;
  createdAt: Date;
  skills: unknown;
  files: unknown;
  assets: unknown;
  agentSetup?: unknown;
};

/** Stored JSON is parsed before it is shown or zipped: null when any part can't be read. */
export function toPluginVersionDetail(row: PluginVersionRow): PluginVersionDetail | null {
  const skills = StoredSkills.safeParse(row.skills);
  const files = StoredFiles.safeParse(row.files);
  const assets = StoredAssets.safeParse(row.assets);
  if (!skills.success || !files.success || !assets.success) return null;
  const manifestText = files.data.find((f) => f.path === MANIFEST_PATH)?.content;
  let manifest: z.infer<typeof Manifest>;
  try {
    const parsed = Manifest.safeParse(JSON.parse(manifestText ?? ""));
    if (!parsed.success) return null;
    manifest = parsed.data;
  } catch {
    return null;
  }
  return {
    version: row.version,
    name: row.name,
    displayName: row.displayName,
    createdAt: row.createdAt.toISOString(),
    manifest: { name: manifest.name, displayName: manifest.displayName, version: manifest.version, description: manifest.description, author: { name: manifest.author.name } },
    commands: files.data.filter((f) => f.path.startsWith("commands/")),
    skills: skills.data.map((s) => ({
      ...s,
      assets: assets.data.filter((a) => a.skill === s.name).map(({ fileId, path, fileName, bytes }) => ({ fileId, path, fileName, bytes })),
    })),
    agentSetup: cleanAgentSetup(row.agentSetup),
  };
}

/** One owned plugin version ("latest" = the newest). Null when absent, not owned or unreadable. */
export async function loadPluginVersionDetail(jobId: string, version: number | "latest", userId: string): Promise<PluginVersionDetail | null> {
  const job = await prisma.skillJob.findFirst({ where: { id: jobId, userId }, select: { pluginLatestVersion: true } });
  if (!job) return null;
  const number = version === "latest" ? job.pluginLatestVersion : version;
  if (number < 1) return null;
  const row = await prisma.skillPluginVersion.findUnique({
    where: { jobId_version: { jobId, version: number } },
    select: { version: true, name: true, displayName: true, createdAt: true, skills: true, files: true, assets: true, agentSetup: true },
  });
  return row ? toPluginVersionDetail(row) : null;
}

const utf8Bytes = (value: string) => new TextEncoder().encode(value).length;
const README_ALLOWANCE = 16 * 1024;

/** skills: the tool-neutral skills package ("chatgpt" is its old name, still accepted). */
export type DownloadFormat = "plugin" | "share" | "skills" | "chatgpt";

/**
 * The zip's size before any bytes load: the share zip carries the plugin twice (readable and as the upload
 * zip); the skills package carries the skills once and each original once more in files/.
 */
export function pluginZipSize(detail: PluginVersionDetail, format: DownloadFormat): number {
  const text = [...detail.commands, ...detail.skills.flatMap((s) => s.files)].reduce((sum, f) => sum + utf8Bytes(f.content), 0) + 4096;
  const assets = detail.skills.flatMap((s) => s.assets).reduce((sum, a) => sum + a.bytes, 0);
  if (format === "plugin") return text + assets;
  if (format === "share") return README_ALLOWANCE + 2 * (text + assets);
  return README_ALLOWANCE + 32 * 1024 + text + 2 * assets;
}

const ALLOWED_PLUGIN_FILE = /^(\.claude-plugin\/plugin\.json|commands\/[a-z0-9]+(-[a-z0-9]+)*\.md)$/;

/**
 * A skill's files and bundled originals as [path inside the skill folder, entry], each path re-checked. Both the
 * plugin zip and the per-skill zips are built from this, so their path checks can't drift apart.
 */
function skillFileEntries(skill: PluginVersionDetail["skills"][number], bytes: ReadonlyMap<string, Uint8Array>): [string, ZippableFile][] {
  if (!isValidSkillName(skill.name)) throw new Error("unsafe skill name");
  const checked = (path: string) => {
    const check = checkSkillPath(path);
    if (!check.ok) throw new Error("unsafe skill file path");
    return check.path;
  };
  const out: [string, ZippableFile][] = skill.files.map((file) => [checked(file.path), strToU8(file.content)]);
  for (const asset of skill.assets) {
    const data = bytes.get(asset.fileId);
    if (!asset.path.startsWith("assets/") || !data) throw new Error("unsafe or missing asset");
    // Office files and images are already compressed: store them as they are.
    out.push([checked(asset.path), [data, { level: 0 }]]);
  }
  return out;
}

/** Every entry path is built here from validated names and re-checked paths; nothing else reaches the archive. */
function pluginEntries(prefix: string, detail: PluginVersionDetail, bytes: ReadonlyMap<string, Uint8Array>): Zippable {
  if (!isValidSkillName(detail.name)) throw new Error("unsafe plugin name");
  const root = `${prefix}${detail.name}/`;
  const entries: Zippable = {};
  const add = (path: string, value: ZippableFile) => {
    const key = `${root}${path}`;
    if (key in entries) throw new Error("duplicate plugin file path");
    entries[key] = value;
  };
  add(MANIFEST_PATH, strToU8(`${JSON.stringify(detail.manifest, null, 2)}\n`));
  for (const command of detail.commands) {
    if (!ALLOWED_PLUGIN_FILE.test(command.path)) throw new Error("unsafe plugin file path");
    add(command.path, strToU8(command.content));
  }
  for (const skill of detail.skills) {
    for (const [path, value] of skillFileEntries(skill, bytes)) add(`skills/${skill.name}/${path}`, value);
  }
  return entries;
}

/** Stable bytes for the same version: every entry carries the version's creation time. */
const zipOptions = (detail: PluginVersionDetail) => ({ mtime: new Date(detail.createdAt) });

/** `<plugin>/.claude-plugin/plugin.json`, `<plugin>/commands/*.md`, `<plugin>/skills/<skill>/…`: one top folder. */
export function buildPluginZip(detail: PluginVersionDetail, bytes: ReadonlyMap<string, Uint8Array>): Uint8Array {
  return zipSync(pluginEntries("", detail, bytes), zipOptions(detail));
}

/** `<plugin>-share/README.md`, `…/plugin/<plugin>/…` (readable) and `…/upload-to-claude/<plugin>.zip` (stored as is). */
export function buildPluginShareZip(detail: PluginVersionDetail, bytes: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const root = `${detail.name}-share/`;
  const readme = renderPluginReadme({
    name: detail.name,
    displayName: detail.displayName,
    description: detail.manifest.description,
    version: detail.manifest.version,
    skills: detail.skills.map((s) => ({ name: s.name, role: s.role, purpose: s.purpose })),
    hasAssets: detail.skills.some((s) => s.assets.length > 0),
  });
  const entries: Zippable = {
    [`${root}README.md`]: strToU8(readme),
    ...pluginEntries(`${root}plugin/`, detail, bytes),
    [`${root}upload-to-claude/${detail.name}.zip`]: [buildPluginZip(detail, bytes), { level: 0 }],
  };
  return zipSync(entries, zipOptions(detail));
}

/** The version's agent setup, or a plain one built from the version for versions made before setups existed. */
export function agentSetupOf(detail: PluginVersionDetail): AgentSetup {
  if (detail.agentSetup) return detail.agentSetup;
  return fallbackAgentSetup({
    title: detail.displayName,
    description: detail.manifest.description,
    outputType: null,
    perUse: [],
    skills: detail.skills.map((s) => ({ name: s.name, role: s.role, description: s.description })),
    files: [...safeFileNames(uniqueOriginals(detail)).values()].map((fileName) => ({ fileName })),
  });
}

/** Each bundled original once (a sub-skill's copy shares the main skill's file). */
function uniqueOriginals(detail: PluginVersionDetail) {
  const seen = new Map<string, { fileId: string; fileName: string }>();
  for (const a of detail.skills.flatMap((s) => s.assets)) if (!seen.has(a.fileId)) seen.set(a.fileId, { fileId: a.fileId, fileName: a.fileName });
  return [...seen.values()];
}

/**
 * A safe, unique entry name for an original in files/ (its own name, made safe; a clash gets a number). The agent
 * setup names files the same way, so what it tells people to upload matches the download.
 */
export function safeFileNames(originals: { fileId: string; fileName: string }[]): Map<string, string> {
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const o of originals) {
    const clean = o.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/^\.+/, "").slice(0, 120) || "file";
    const dot = clean.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
    let name = clean;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${stem}-${i}${ext}`;
    used.add(name.toLowerCase());
    out.set(o.fileId, name);
  }
  return out;
}

/** One skill on its own, as ChatGPT and Claude upload a skill: a zip with one top folder holding SKILL.md. */
function skillZip(skill: PluginVersionDetail["skills"][number], bytes: ReadonlyMap<string, Uint8Array>, createdAt: string): Uint8Array {
  const entries: Zippable = {};
  for (const [path, value] of skillFileEntries(skill, bytes)) {
    const key = `${skill.name}/${path}`;
    if (key in entries) throw new Error("duplicate skill file path");
    entries[key] = value;
  }
  return zipSync(entries, { mtime: new Date(createdAt) });
}

/**
 * The skills package, for whichever tool the person uses: one upload zip per skill, the instructions, the
 * name/description/starters, ChatGPT's builder brief, the originals in files/, and a README with the steps
 * for ChatGPT, Claude and other tools.
 */
export function buildSkillsPackage(detail: PluginVersionDetail, bytes: ReadonlyMap<string, Uint8Array>): Uint8Array {
  if (!isValidSkillName(detail.name)) throw new Error("unsafe plugin name");
  const setup = agentSetupOf(detail);
  const root = `${detail.name}-skills/`;
  const F = SKILLS_PACKAGE_FILES;
  const originals = uniqueOriginals(detail);
  const names = safeFileNames(originals);
  const entries: Zippable = {
    [`${root}README.txt`]: strToU8(renderSkillsReadme(setup, detail.skills.map((s) => s.name), [...names.values()])),
    [`${root}${F.instructions}`]: strToU8(`${setup.instructions}\n`),
    [`${root}${F.builderBrief}`]: strToU8(`${setup.builderBrief}\n`),
    [`${root}${F.details}`]: strToU8(
      [`Name\n${setup.name}`, `Description\n${setup.description}`, `Conversation starters\n${setup.starters.join("\n")}`].join("\n\n") + "\n",
    ),
  };
  for (const skill of detail.skills) entries[`${root}skills/${skill.name}.zip`] = [skillZip(skill, bytes, detail.createdAt), { level: 0 }];
  for (const o of originals) {
    const data = bytes.get(o.fileId);
    if (!data) throw new Error("missing original");
    entries[`${root}files/${names.get(o.fileId)}`] = [data, { level: 0 }];
  }
  return zipSync(entries, zipOptions(detail));
}

/** Loads each bundled original once (a sub-skill's copy shares the main skill's bytes). Removed files still load. */
async function assetBytes(jobId: string, detail: PluginVersionDetail): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const fileId of new Set(detail.skills.flatMap((s) => s.assets.map((a) => a.fileId)))) {
    const row = await prisma.skillJobFile.findFirst({ where: { id: fileId, jobId }, select: { data: true, storageKey: true, size: true } });
    if (!row) throw new AssetMissingError();
    out.set(fileId, await loadJobFileBytes(row));
  }
  return out;
}

/** `<plugin>-v<n>.zip` or `<plugin>-v<n>-share.zip`. The size limit is checked before any bytes load. */
export async function downloadPluginVersion(
  jobId: string,
  version: number | "latest",
  userId: string,
  format: DownloadFormat,
): Promise<{ bytes: Uint8Array; filename: string }> {
  if (!(await prisma.skillJob.findFirst({ where: { id: jobId, userId }, select: { id: true } }))) throw new JobNotFoundError();
  const detail = await loadPluginVersionDetail(jobId, version, userId);
  if (!detail) throw new VersionNotFoundError();
  if (pluginZipSize(detail, format) > JOB_LIMITS.packZipBytes) throw new PackTooLargeError();
  const bytes = await assetBytes(jobId, detail);
  if (format === "skills" || format === "chatgpt") return { bytes: buildSkillsPackage(detail, bytes), filename: `${detail.name}-skills-v${detail.version}.zip` };
  return format === "plugin"
    ? { bytes: buildPluginZip(detail, bytes), filename: `${detail.name}-v${detail.version}.zip` }
    : { bytes: buildPluginShareZip(detail, bytes), filename: `${detail.name}-v${detail.version}-share.zip` };
}
