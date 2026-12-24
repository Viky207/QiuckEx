/**
 * Design tokens — single TypeScript entry point for colours, typography,
 * spacing, semantic payment statuses, and network badges. Values are sourced
 * from @quickex/design-tokens so web, Tailwind, and mobile stay in lockstep.
 */
import {
  tokens,
  paymentStatusTokens,
  networkBadgeTokens,
  themes,
  getPaymentStatusColors,
  getNetworkBadgeColors,
} from "@quickex/design-tokens";

export const colors = {
  primary: tokens.color.brand.primary,
  secondary: tokens.color.brand.secondary,
  destructive: tokens.color.brand.destructive,
  muted: tokens.color.brand.muted,
  neutral: tokens.color.neutral,
} as const;

export const typography = {
  fontSize: tokens.fontSize,
  fontWeight: tokens.fontWeight,
} as const;

export const spacing = tokens.spacing;
export const borderRadius = tokens.borderRadius;

/**
 * Visual treatment for unverified assets (#593 / #804).
 */
export const unverifiedAsset = {
  badge: {
    background: paymentStatusTokens.unverifiedAsset.light.background,
    foreground: paymentStatusTokens.unverifiedAsset.light.foreground,
    border: paymentStatusTokens.unverifiedAsset.light.border,
  },
  icon: {
    color: paymentStatusTokens.unverifiedAsset.light.icon,
  },
} as const;

export {
  paymentStatusTokens,
  networkBadgeTokens,
  themes,
  getPaymentStatusColors,
  getNetworkBadgeColors,
};

export const designTokens = {
  colors,
  typography,
  spacing,
  borderRadius,
  unverifiedAsset,
  paymentStatus: paymentStatusTokens,
  network: networkBadgeTokens,
  themes,
} as const;

export type DesignTokens = typeof designTokens;
export default designTokens;
