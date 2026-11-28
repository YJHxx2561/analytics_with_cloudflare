export function checkUrl(url: string): boolean {
  try {
    new URL(url);
    return true;
  } catch (error) {
    return false;
  }
}

export function getUrlData(url: string): { pathname: string, hostname: string } {
  const { pathname, hostname } = new URL(url);
  return { pathname, hostname };
}

/**
 * 可选的域名白名单校验。未配置（或留空）时直接放行。
 * 支持三种写法，逗号分隔：
 *   - 精确域名：example.com
 *   - 通配子域：*.example.com（同时匹配 example.com 本身）
 *   - 关键词：yjhup（域名中包含该字符串即匹配）
 */
export function isHostAllowed(hostname: string, allowed: string | undefined): boolean {
  if (!allowed || !allowed.trim()) return true;
  const host = hostname.toLowerCase();
  return allowed
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
    .some((pattern) => {
      if (pattern === '*') return true;
      if (pattern.startsWith('*.')) {
        const base = pattern.slice(2);
        return host === base || host.endsWith('.' + base);
      }
      return host === pattern || host.includes(pattern);
    });
}

/** 从环境变量解析整数，非法值回退到默认值并限制在 [min, max] */
export function parseBoundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : fallback;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}
