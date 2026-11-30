// hooks/useIdentity.ts
import { useState } from 'react';
import { getIdentityParams, type IdentityData } from '@/lib/tracking/identity';
import { getOrInitUtmParams, type UTMParams } from '@/lib/tracking/utm';

export type FullIdentityData = IdentityData & UTMParams;

function readIdentity(): FullIdentityData | null {
    // Identity lives in browser storage: on the server there is none yet.
    if (typeof window === 'undefined') return null;
    return {
        ...getIdentityParams(),
        ...getOrInitUtmParams(),
    };
}

// The value is only read when a lead is submitted, never rendered, so the
// server (null) and the client (stored ids) can differ without a hydration mismatch.
export function useIdentity() {
    const [identity] = useState(readIdentity);
    return identity;
}
