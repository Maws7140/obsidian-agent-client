/**
 * Avatar recipe: the serializable description of a designed avatar.
 *
 * A recipe is everything needed to reproduce an avatar deterministically from
 * DiceBear, plus the crop the user chose. Recipes are stored per target (agent
 * id or the floating button) so reopening the designer resumes the last
 * design instead of starting from scratch.
 */

import { createAvatar } from "@dicebear/core";
import type { StyleOptions } from "@dicebear/core";

import {
	DEFAULT_AVATAR_STYLE_ID,
	getAvatarStyleEntry,
	listStyleControls,
} from "./dicebear-styles";

export type AvatarBackgroundMode = "none" | "solid" | "gradient";

export interface AvatarCrop {
	/** Crop rect in fractions of the rendered square (0 - 1). */
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface AvatarRecipe {
	styleId: string;
	seed: string;
	flip: boolean;
	rotate: number;
	scale: number;
	radius: number;
	translateX: number;
	translateY: number;
	backgroundMode: AvatarBackgroundMode;
	backgroundColor: string;
	backgroundColorEnd: string;
	backgroundRotation: number;
	/** Per-style option values. `""` means "pick from the seed". */
	styleOptions: Record<string, string | number>;
	crop: AvatarCrop | null;
	outputSize: number;
}

export const AVATAR_OUTPUT_SIZES = [64, 128, 256, 512];

export const DEFAULT_AVATAR_RECIPE: AvatarRecipe = {
	styleId: DEFAULT_AVATAR_STYLE_ID,
	seed: "",
	flip: false,
	rotate: 0,
	scale: 100,
	radius: 50,
	translateX: 0,
	translateY: 0,
	backgroundMode: "solid",
	backgroundColor: "1e88e5",
	backgroundColorEnd: "6d4c41",
	backgroundRotation: 0,
	styleOptions: {},
	crop: null,
	outputSize: 256,
};

const SEED_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Generate a short random seed string. */
export function randomSeed(length = 10): string {
	const bytes = new Uint8Array(length);
	crypto.getRandomValues(bytes);
	let seed = "";
	for (const byte of bytes) {
		seed += SEED_ALPHABET[byte % SEED_ALPHABET.length];
	}
	return seed;
}

/** Normalize a hex color to six lowercase digits without `#`. */
export function normalizeHex(value: string, fallback: string): string {
	const trimmed = value.trim().replace(/^#/, "");
	if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
		return trimmed
			.toLowerCase()
			.split("")
			.map((char) => char + char)
			.join("");
	}
	if (/^[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
	return fallback;
}

/** Convert a stored hex (no `#`) to the `#rrggbb` form color inputs expect. */
export function toCssHex(value: string, fallback: string): string {
	return `#${normalizeHex(value, fallback)}`;
}

function clampNumber(
	value: unknown,
	min: number,
	max: number,
	fallback: number,
): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
	return Math.min(max, Math.max(min, value));
}

/** Coerce persisted JSON into a valid recipe, filling gaps with defaults. */
export function normalizeAvatarRecipe(raw: unknown): AvatarRecipe {
	const source = (raw ?? {}) as Record<string, unknown>;
	const D = DEFAULT_AVATAR_RECIPE;
	const entry = getAvatarStyleEntry(
		typeof source.styleId === "string" ? source.styleId : D.styleId,
	);

	const allowedKeys = new Set(
		listStyleControls(entry.style.schema).map((control) => control.key),
	);
	const styleOptions: Record<string, string | number> = {};
	const rawOptions = (source.styleOptions ?? {}) as Record<string, unknown>;
	for (const [key, value] of Object.entries(rawOptions)) {
		if (!allowedKeys.has(key)) continue;
		if (typeof value === "string" || typeof value === "number") {
			styleOptions[key] = value;
		}
	}

	const rawCrop = (source.crop ?? null) as Record<string, unknown> | null;
	const crop =
		rawCrop &&
		["x", "y", "width", "height"].every(
			(key) => typeof rawCrop[key] === "number",
		)
			? {
					x: clampNumber(rawCrop.x, 0, 1, 0),
					y: clampNumber(rawCrop.y, 0, 1, 0),
					width: clampNumber(rawCrop.width, 0.01, 1, 1),
					height: clampNumber(rawCrop.height, 0.01, 1, 1),
				}
			: null;

	return {
		styleId: entry.id,
		seed: typeof source.seed === "string" ? source.seed : D.seed,
		flip: typeof source.flip === "boolean" ? source.flip : D.flip,
		rotate: clampNumber(source.rotate, 0, 360, D.rotate),
		scale: clampNumber(source.scale, 50, 200, D.scale),
		radius: clampNumber(source.radius, 0, 50, D.radius),
		translateX: clampNumber(source.translateX, -100, 100, D.translateX),
		translateY: clampNumber(source.translateY, -100, 100, D.translateY),
		backgroundMode:
			source.backgroundMode === "none" ||
			source.backgroundMode === "solid" ||
			source.backgroundMode === "gradient"
				? source.backgroundMode
				: D.backgroundMode,
		backgroundColor: normalizeHex(
			typeof source.backgroundColor === "string"
				? source.backgroundColor
				: "",
			D.backgroundColor,
		),
		backgroundColorEnd: normalizeHex(
			typeof source.backgroundColorEnd === "string"
				? source.backgroundColorEnd
				: "",
			D.backgroundColorEnd,
		),
		backgroundRotation: clampNumber(
			source.backgroundRotation,
			0,
			360,
			D.backgroundRotation,
		),
		styleOptions,
		crop,
		outputSize:
			typeof source.outputSize === "number" &&
			AVATAR_OUTPUT_SIZES.includes(source.outputSize)
				? source.outputSize
				: D.outputSize,
	};
}

/** Build the DiceBear option object for a recipe. */
export function buildAvatarOptions(
	recipe: AvatarRecipe,
	size: number,
): StyleOptions<Record<string, unknown>> {
	const options: Record<string, unknown> = {
		size,
		flip: recipe.flip,
		rotate: recipe.rotate,
		scale: recipe.scale,
		radius: recipe.radius,
		translateX: recipe.translateX,
		translateY: recipe.translateY,
	};

	if (recipe.seed.trim().length > 0) options.seed = recipe.seed.trim();

	if (recipe.backgroundMode === "none") {
		options.backgroundColor = ["transparent"];
	} else if (recipe.backgroundMode === "solid") {
		options.backgroundColor = [recipe.backgroundColor];
		options.backgroundType = ["solid"];
	} else {
		options.backgroundColor = [
			recipe.backgroundColor,
			recipe.backgroundColorEnd,
		];
		options.backgroundType = ["gradientLinear"];
		options.backgroundRotation = [recipe.backgroundRotation];
	}

	for (const [key, value] of Object.entries(recipe.styleOptions)) {
		if (typeof value === "number") {
			options[key] = value;
			continue;
		}
		if (value.trim().length === 0) continue;
		options[key] = [value];
	}

	return options;
}

/** Render a recipe to an SVG string. */
export function renderAvatarSvg(recipe: AvatarRecipe, size: number): string {
	const entry = getAvatarStyleEntry(recipe.styleId);
	return createAvatar(
		entry.style,
		buildAvatarOptions(recipe, size),
	).toString();
}

/** Render a recipe to an `image/svg+xml` data URI, usable in an `img` tag. */
export function renderAvatarDataUri(
	recipe: AvatarRecipe,
	size: number,
): string {
	const entry = getAvatarStyleEntry(recipe.styleId);
	return createAvatar(
		entry.style,
		buildAvatarOptions(recipe, size),
	).toDataUri();
}
