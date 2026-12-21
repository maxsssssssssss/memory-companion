import { isProductId, type ProductId } from "./product-catalog";

export function productPreferenceKey(accountId: string) {
  return `daily-brief:${accountId}:last-product`;
}

export function readLastProduct(accountId: string, storage?: Pick<Storage, "getItem">) {
  try {
    const target = storage ?? (typeof window === "undefined" ? null : window.localStorage);
    const value = target?.getItem(productPreferenceKey(accountId)) ?? null;
    return isProductId(value) ? value : null;
  } catch {
    return null;
  }
}

export function rememberLastProduct(
  accountId: string,
  productId: ProductId,
  storage?: Pick<Storage, "setItem">
) {
  try {
    const target = storage ?? (typeof window === "undefined" ? null : window.localStorage);
    target?.setItem(productPreferenceKey(accountId), productId);
  } catch {
    // This shortcut is optional. Never evict user data to make room for it.
  }
}
