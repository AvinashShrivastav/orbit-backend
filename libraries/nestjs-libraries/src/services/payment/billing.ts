// Whether plan limits apply. Payment keys alone never switch this on: payments can be set up and tried in
// test mode while everyone keeps working without limits. BILLING=on is the switch.
export const billingOn = () => !!process.env.STRIPE_PUBLISHABLE_KEY || process.env.BILLING === 'on';

export const dodoReady = () => !!process.env.DODO_PAYMENTS_API_KEY && !!process.env.DODO_PAYMENTS_WEBHOOK_KEY && !!process.env.DODO_PRODUCTS;
export const dodoLive = () => process.env.DODO_PAYMENTS_MODE === 'live';

// How a subscription row that nobody pays for is marked: the free start of a new startup, and a further
// workspace covered by its owner's plan (brand:<the paying workspace>)
export const FREE_START = 'free';
export const COVERED_BY = 'brand:';
export const isPaidWithDodo = (row?: { provider: string; identifier: string | null } | null) => row?.provider === 'dodo' && !!row.identifier && row.identifier !== FREE_START && !row.identifier.startsWith(COVERED_BY);
