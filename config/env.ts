// config/env.ts
import { z } from 'zod';

/**
 * Schema validation for environment variables.
 * This ensures the app crashes early (or throws specific errors)
 * if critical configuration is missing, rather than failing silently at runtime.
 */
const envSchema = z.object({
    // Meta Pixel
    // Optional for development / test. We will warn in production if missing.
    NEXT_PUBLIC_PIXEL_ID: z.string().optional().default(''),

    // NEW: Google Analytics 4
    NEXT_PUBLIC_GA_ID: z.string().optional().default(''),

    // Contact Information
    // We expect numbers in string format (e.g., "521656...")
    NEXT_PUBLIC_WHATSAPP_NUMBER: z.string().optional().default('526562024139'),
    NEXT_PUBLIC_PHONE: z.string().optional().default('656 202 4139'),

    // Site Metadata
    // Transform URL to remove trailing '/' if user accidentally adds it
    NEXT_PUBLIC_SITE_URL: z
        .string()
        .url()
        .optional()
        .default('https://www.concretodejuarez.com')
        .transform((url) => (url?.endsWith('/') ? url.slice(0, -1) : url)),
    NEXT_PUBLIC_BRAND_NAME: z.string().optional().default('Concreto y Equipos de Juárez'),
    NEXT_PUBLIC_CURRENCY: z.string().optional().default('MXN'),
});

/**
 * Helper to parse process.env safely.
 * In Next.js, process.env is available at build time for client-side variables.
 */
const processEnv = {
    NEXT_PUBLIC_PIXEL_ID: process.env.NEXT_PUBLIC_PIXEL_ID,
    NEXT_PUBLIC_GA_ID: process.env.NEXT_PUBLIC_GA_ID,
    NEXT_PUBLIC_WHATSAPP_NUMBER: process.env.NEXT_PUBLIC_WHATSAPP_NUMBER,
    NEXT_PUBLIC_PHONE: process.env.NEXT_PUBLIC_PHONE,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_BRAND_NAME: process.env.NEXT_PUBLIC_BRAND_NAME,
    NEXT_PUBLIC_CURRENCY: process.env.NEXT_PUBLIC_CURRENCY,
};

// Parse and validate
const parsed = envSchema.safeParse(processEnv);

if (!parsed.success && process.env.NODE_ENV !== 'test') {
    console.error(
        '❌ Invalid environment variables:',
        JSON.stringify(parsed.error.format(), null, 4)
    );
    // Fail closed in production: never run with unvalidated configuration.
    if (process.env.NODE_ENV === 'production') {
        throw new Error('Invalid environment variables: refusing to start in production.');
    }
    // In dev we fall back to the raw values to allow partial setups.
}

// Fail closed at server start in real production: without Supabase every lead would be lost.
// Skipped in the build phase, in Vercel Preview, in the browser and in tests.
const REQUIRED_SERVER_ENV = [
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
] as const;

if (
    typeof window === 'undefined' &&
    process.env.NODE_ENV === 'production' &&
    process.env.NEXT_PHASE !== 'phase-production-build' &&
    process.env.VERCEL_ENV !== 'preview'
) {
    const missing = REQUIRED_SERVER_ENV.filter((key) => !process.env[key]);
    if (missing.length > 0) {
        console.error('❌ Missing required environment variables:', missing.join(', '));
        throw new Error('Missing required environment variables: refusing to start in production.');
    }
}

export const env = parsed.success
    ? parsed.data
    : (processEnv as unknown as z.infer<typeof envSchema>); // Fallback to raw (unsafe) if validation fails to prevent full crash during partial dev setup

// Extra safety: warn in production if Pixel ID is missing
if (process.env.NODE_ENV === 'production' && !env.NEXT_PUBLIC_PIXEL_ID) {
    // Do not throw, but make it very visible in logs.
    // Meta Pixel will simply not be initialized.
     
    console.warn(
        '⚠️ NEXT_PUBLIC_PIXEL_ID is empty. Meta Pixel will not be initialized in production.'
    );
}
