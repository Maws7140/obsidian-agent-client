/**
 * Persistence helpers for designed avatars.
 *
 * Designed avatars are written into the vault as PNG files so they sync with
 * the vault and stay out of `data.json`. The returned vault-relative path is
 * what `resolveImageSrc` expects, so the saved file works in every place that
 * already renders agent images.
 */

import { normalizePath, TFolder, type App } from "obsidian";

export const DEFAULT_AVATAR_FOLDER = "Agent Client/Avatars";

/** Create a folder and any missing parents. Existing folders are left alone. */
export async function ensureFolder(
	app: App,
	folderPath: string,
): Promise<void> {
	const normalized = normalizePath(folderPath);
	if (normalized.length === 0 || normalized === "/") return;

	const segments = normalized.split("/").filter((part) => part.length > 0);
	let current = "";
	for (const segment of segments) {
		current = current.length > 0 ? `${current}/${segment}` : segment;
		const existing = app.vault.getAbstractFileByPath(current);
		if (existing instanceof TFolder) continue;
		if (existing) {
			throw new Error(`"${current}" exists but is not a folder`);
		}
		try {
			await app.vault.createFolder(current);
		} catch (error) {
			// Another writer may have created it between the check and the call.
			if (
				!(app.vault.getAbstractFileByPath(current) instanceof TFolder)
			) {
				throw error;
			}
		}
	}
}

/** Turn a label into a filename-safe slug. */
export function slugifyForFilename(value: string): string {
	const slug = value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40);
	return slug.length > 0 ? slug : "agent";
}

/** `20261201-164500` style stamp, used to keep saved avatars unique. */
export function fileTimestamp(date = new Date()): string {
	const pad = (value: number) => String(value).padStart(2, "0");
	return (
		`${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
		`-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
	);
}

/**
 * Write a PNG into the vault and return its vault-relative path.
 *
 * If the target path is somehow taken, the existing file is overwritten only
 * when it is a file created by this designer in the same second; otherwise a
 * numeric suffix is added.
 */
export async function writeAvatarPng(
	app: App,
	folderPath: string,
	fileName: string,
	bytes: ArrayBuffer,
): Promise<string> {
	await ensureFolder(app, folderPath);
	const folder = normalizePath(folderPath);
	const base = fileName.replace(/\.png$/i, "");

	let path = normalizePath(`${folder}/${base}.png`);
	let counter = 1;
	while (app.vault.getAbstractFileByPath(path)) {
		path = normalizePath(`${folder}/${base}-${counter}.png`);
		counter += 1;
	}

	await app.vault.createBinary(path, bytes);
	return path;
}
