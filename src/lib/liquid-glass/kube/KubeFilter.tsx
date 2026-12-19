import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { generateDisplacementTexture } from "./displacementTexture";
import { generateSpecularTexture } from "./specularTexture";
import type { KubeProfile } from "./profiles";

export interface KubeFilterProps {
  id: string;
  width: number;
  height: number;
  bezel: number;
  profile: KubeProfile;
  thickness: number;
  refractionScale: number;
  lightAngle: number;
  shininess: number;
  borderRadius?: number;
  specularOpacity: number;
  blur?: number;
  /**
   * Optional id for a second, cheaper filter used by small/medium glass
   * elements. When provided, two filters are rendered: the full-quality
   * filter at `id` and a lite variant at `liteId`.
   */
  liteId?: string;
  /**
   * When true, the filter is authored in objectBoundingBox units so a single
   * filter can scale to elements of any size. Width/height are ignored and a
   * fixed-resolution unit-square texture is generated; bezel and borderRadius
   * are interpreted as fractions of the element's smaller dimension.
   */
  normalized?: boolean;
}

export type KubeFilterBaseProps = Omit<
  KubeFilterProps,
  "id" | "width" | "height" | "liteId" | "normalized"
>;

interface LiquidGlassSettingsLike {
  profile?: KubeProfile;
  bezel?: number;
  refraction?: number;
  thickness?: number;
  lightAngle?: number;
  specularOpacity?: number;
  blur?: number;
}

/**
 * Convert user-facing liquid-glass settings into the derived KubeFilter props.
 * Shared by ThemeProvider (global filter) and useCustomKubeFilter (per-component
 * overrides).
 */
export function kubePropsFromLiquidGlass(
  settings: Partial<LiquidGlassSettingsLike>
): KubeFilterBaseProps {
  const profile = settings.profile ?? "convex-circle";
  const bezel = settings.bezel ?? 55;
  const refraction = settings.refraction ?? 90;
  const thickness = settings.thickness ?? 90;

  return {
    profile,
    bezel: bezel / 400,
    thickness: thickness / 100,
    refractionScale:
      (refraction / 100) * 0.15 * (thickness / 90),
    lightAngle: settings.lightAngle ?? -150,
    shininess: 6,
    specularOpacity: (settings.specularOpacity ?? 50) / 100,
    borderRadius: 0.03,
    blur: ((settings.blur ?? 25) / 100) * (30 / 400),
  };
}

export const LIQUID_GLASS_FILTER_ID = "lg-liquid-glass-filter";
export const LIQUID_GLASS_FILTER_LITE_ID = "lg-liquid-glass-filter-lite";

const NORMALIZED_TEXTURE_SIZE = 256;

const GENERATION_DEBOUNCE_MS = 100;

// ---------------------------------------------------------------
// Host tier + texture cache
// ---------------------------------------------------------------

let lowPowerHost: boolean | null = null;

/**
 * True on hosts where the SVG displacement/specular pipeline is too
 * expensive to run: Windows WebView2 (ANGLE/DWM readbacks stall the
 * compositor there), low-RAM machines, and reduced-motion users.
 * Glass falls back to the plain CSS surface on these hosts.
 */
export function isLowPowerGlassHost(): boolean {
  if (lowPowerHost !== null) return lowPowerHost;
  let result = false;
  if (typeof navigator !== "undefined") {
    const ua = navigator.userAgent || "";
    // WebView2 on Windows — the reported GPU cost of feDisplacementMap +
    // feBlend chains comes from ANGLE/DWM, not from the JS side.
    if (/Windows/i.test(ua)) result = true;
    // Chromium-only hint; WebKitGTK leaves it undefined.
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (!result && typeof mem === "number" && mem <= 4) result = true;
  }
  if (
    !result &&
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    result = true;
  }
  lowPowerHost = result;
  return result;
}

/**
 * Module-level cache for generated texture data URLs. Every KubeFilter
 * mount used to re-run the canvas generators; remounts (tab switches,
 * modal open/close) are now O(1) lookups keyed on the exact generator
 * inputs. Bounded so a long session with many slider tweaks cannot grow
 * without limit.
 */
const texCache = new Map<string, string | null>();
const TEX_CACHE_MAX = 64;

function cachedTex(key: string, make: () => string | null): string | null {
  const hit = texCache.get(key);
  if (hit !== undefined) return hit;
  const value = make();
  if (texCache.size >= TEX_CACHE_MAX) texCache.clear();
  texCache.set(key, value);
  return value;
}

/**
 * Generate a filter texture immediately on first mount (so the SVG filter is
 * ready before paint), then debounce + schedule in requestAnimationFrame for
 * subsequent dependency changes (e.g. dragging sliders).
 */
function useFilterTextureEffect(
  generate: () => (() => void) | void,
  deps: React.DependencyList
) {
  // The layout pass generates once for the first paint. The passive effect
  // must skip that same run: the old `first` flag was already flipped by
  // the layout pass before the passive effect ran, so EVERY mount
  // regenerated every texture a second time (data-URL encode + feImage
  // upload, ×2 when a lite filter was requested).
  const skipPassive = useRef(true);

  // First render: run synchronously in the layout phase so the filter is
  // already in the DOM on the first paint. This avoids the ~100-300 ms
  // visible delay where glass overlays open before the texture is ready.
  useLayoutEffect(() => {
    generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subsequent changes: debounce to avoid regenerating on every slider tick.
  useEffect(() => {
    if (skipPassive.current) {
      skipPassive.current = false;
      return;
    }
    let mounted = true;
    let raf = 0;
    let cleanup: (() => void) | void;

    const timeout = setTimeout(() => {
      raf = requestAnimationFrame(() => {
        if (mounted) {
          cleanup = generate();
        }
      });
    }, GENERATION_DEBOUNCE_MS);

    return () => {
      mounted = false;
      clearTimeout(timeout);
      cancelAnimationFrame(raf);
      if (cleanup) cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export function KubeFilter({
  id,
  width,
  height,
  bezel,
  profile,
  thickness,
  refractionScale,
  lightAngle,
  shininess,
  borderRadius,
  specularOpacity,
  blur = 0,
  liteId,
  normalized = false,
}: KubeFilterProps) {
  const [displacementUrl, setDisplacementUrl] = useState<string | null>(null);
  const [specularUrl, setSpecularUrl] = useState<string | null>(null);
  const [specularLiteUrl, setSpecularLiteUrl] = useState<string | null>(null);

  const texWidth = normalized ? NORMALIZED_TEXTURE_SIZE : width;
  const texHeight = normalized ? NORMALIZED_TEXTURE_SIZE : height;
  const texBezel = normalized
    ? Math.max(1, bezel * NORMALIZED_TEXTURE_SIZE)
    : bezel;
  // Keep the displacement/specular corner radius at least as large as the
  // bezel. If the bezel reaches past the rounded corner into the flat interior,
  // the texture samples the flat-SDF region with bad normals and produces
  // sharp triangular artifacts.
  const effectiveBorderRadius = Math.max(borderRadius ?? 0.15, bezel);
  const texBorderRadius = normalized
    ? Math.max(0, effectiveBorderRadius * NORMALIZED_TEXTURE_SIZE)
    : effectiveBorderRadius;

  // Windows WebView2 / low-spec hosts skip the SVG pipeline entirely —
  // callers gate the `backdrop-filter: url(#…)` style on the same check,
  // so nothing references a filter that was never generated.
  const lowPower = isLowPowerGlassHost();

  // Displacement only depends on geometry and physics profile.
  useFilterTextureEffect(() => {
    if (lowPower) return;
    const displacement = cachedTex(
      `d|${texWidth}|${texHeight}|${texBezel}|${profile}|${thickness}|${texBorderRadius}`,
      () =>
        generateDisplacementTexture({
          width: texWidth,
          height: texHeight,
          bezel: texBezel,
          profile,
          thickness,
          borderRadius: texBorderRadius,
        })?.url ?? null
    );

    setDisplacementUrl(displacement);
  }, [texWidth, texHeight, texBezel, profile, thickness, texBorderRadius]);

  // Specular depends on lighting; the lite variant bakes in specularOpacity
  // so it can drop the feComponentTransfer primitive.
  useFilterTextureEffect(() => {
    if (lowPower) return;
    const full = cachedTex(
      `s|${texWidth}|${texHeight}|${texBezel}|${profile}|${lightAngle}|${shininess}|${texBorderRadius}|1`,
      () =>
        generateSpecularTexture({
          width: texWidth,
          height: texHeight,
          bezel: texBezel,
          profile,
          lightAngle,
          shininess,
          borderRadius: texBorderRadius,
          opacity: 1,
        })
    );

    const lite = liteId
      ? cachedTex(
          `s|${texWidth}|${texHeight}|${texBezel}|${profile}|${lightAngle}|${shininess}|${texBorderRadius}|${specularOpacity}`,
          () =>
            generateSpecularTexture({
              width: texWidth,
              height: texHeight,
              bezel: texBezel,
              profile,
              lightAngle,
              shininess,
              borderRadius: texBorderRadius,
              opacity: specularOpacity,
            })
        )
      : null;

    setSpecularUrl(full);
    setSpecularLiteUrl(lite);
  }, [
    texWidth,
    texHeight,
    texBezel,
    profile,
    lightAngle,
    shininess,
    texBorderRadius,
    specularOpacity,
    liteId,
  ]);

  if (lowPower || !displacementUrl || !specularUrl) return null;

  const filterAttrs = normalized
    ? {
        filterUnits: "objectBoundingBox",
        primitiveUnits: "objectBoundingBox",
        x: "0",
        y: "0",
        width: "1",
        height: "1",
      }
    : {
        x: "0",
        y: "0",
        width: "100%",
        height: "100%",
      };

  const imageAttrs = normalized
    ? { x: "0", y: "0", width: "1", height: "1" }
    : { x: "0", y: "0", width, height };

  return (
    <svg width="0" height="0" className="absolute" aria-hidden="true">
      <defs>
        <filter id={id} colorInterpolationFilters="sRGB" {...filterAttrs}>
          <feImage
            href={displacementUrl}
            {...imageAttrs}
            preserveAspectRatio="none"
            result="displacementMap"
          />
          <feImage
            href={specularUrl}
            {...imageAttrs}
            preserveAspectRatio="none"
            result="specularMap"
          />
          <feGaussianBlur
            in="SourceGraphic"
            stdDeviation={blur}
            result="blurred"
          />
          <feDisplacementMap
            in="blurred"
            in2="displacementMap"
            scale={refractionScale}
            xChannelSelector="R"
            yChannelSelector="G"
            result="refracted"
          />
          <feComponentTransfer in="specularMap" result="specularAlpha">
            <feFuncA type="linear" slope={specularOpacity} />
          </feComponentTransfer>
          <feBlend
            in="specularAlpha"
            in2="refracted"
            mode="screen"
          />
        </filter>

        {liteId && specularLiteUrl && (
          <filter
            id={liteId}
            colorInterpolationFilters="sRGB"
            {...filterAttrs}
          >
            <feImage
              href={displacementUrl}
              {...imageAttrs}
              preserveAspectRatio="none"
              result="displacementMap"
            />
            <feImage
              href={specularLiteUrl}
              {...imageAttrs}
              preserveAspectRatio="none"
              result="specularMap"
            />
            {/* no feGaussianBlur in the lite tier: on WebView2/ANGLE the
                blur pass over the backdrop is the most expensive link in
                the chain, and at lite stdDeviation it is visually nil */}
            <feDisplacementMap
              in="SourceGraphic"
              in2="displacementMap"
              scale={refractionScale}
              xChannelSelector="R"
              yChannelSelector="G"
              result="refracted"
            />
            <feBlend
              in="specularMap"
              in2="refracted"
              mode="screen"
            />
          </filter>
        )}
      </defs>
    </svg>
  );
}

let backdropFilterSupportChecked = false;
let backdropFilterSupportResult = false;

/**
 * True when the browser supports SVG filters applied via `backdrop-filter`,
 * which is the technique described by kube.io. Currently this is Chrome-only.
 */
export function supportsKubeBackdropFilter(): boolean {
  if (backdropFilterSupportChecked) return backdropFilterSupportResult;
  if (typeof CSS === "undefined" || !CSS.supports) {
    backdropFilterSupportChecked = true;
    backdropFilterSupportResult = false;
    return false;
  }
  backdropFilterSupportResult = CSS.supports(
    "backdrop-filter",
    "url(#kube-support-test)"
  );
  backdropFilterSupportChecked = true;
  return backdropFilterSupportResult;
}

export function useKubeFilterId(): string {
  return useId().replace(/:/g, "-");
}
