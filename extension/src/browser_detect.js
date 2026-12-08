/**
 * Detect browser name ("Firefox", "Thorium", "Edge", "Chrome", or "Chromium")
 * using runtime.getBrowserInfo (Firefox), navigator.userAgentData.brands, and userAgent fallback.
 */
export function detectBrowserName(userAgentData, userAgent = "", browserInfo = null) {
  const infoName = String(browserInfo?.name || "").trim();
  if (infoName && /firefox|iceweasel|librewolf|waterfox|zen|floorp/i.test(infoName)) {
    return "Firefox";
  }

  const brands = Array.isArray(userAgentData?.brands) ? userAgentData.brands : [];
  const brandNames = brands.map((b) => String(b?.brand || ""));

  for (const name of brandNames) {
    if (/thorium/i.test(name)) return "Thorium";
  }
  for (const name of brandNames) {
    if (/edge/i.test(name)) return "Edge";
  }
  for (const name of brandNames) {
    if (/google chrome/i.test(name)) return "Chrome";
  }
  for (const name of brandNames) {
    if (/chromium/i.test(name)) return "Chromium";
  }

  const ua = String(userAgent || "");
  if (/\bfirefox\//i.test(ua)) return "Firefox";
  if (/thorium/i.test(ua)) return "Thorium";
  if (/\bedg\//i.test(ua)) return "Edge";
  if (/\bchrome\//i.test(ua)) return "Chrome";
  return "Chrome";
}
