import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  /** The Google profile name, when the token carries the profile scope. */
  name?: string;
}

/**
 * Google is the only OAuth provider in v1 (PRD §9.1).
 *
 * The service is a config seam: it is inert until credentials exist, so the
 * milestone completes without them and sign-in fails with a message naming
 * exactly what an operator must set, rather than crashing on boot.
 */
@Injectable()
export class GoogleOauthService {
  private value(key: string): string {
    return (process.env[key] ?? '').trim();
  }

  /**
   * The client ID is a public value — it ships inside every token request the
   * browser makes — so the web app reads it from here rather than from a
   * second build-time variable of its own. One place to set it, and a sign-in
   * button that can tell whether it is configured before it draws itself.
   */
  clientId(): string {
    return this.value('GOOGLE_CLIENT_ID');
  }

  /**
   * The client ID alone. This flow never exchanges an authorization code, so
   * there is no client secret to hold — the browser gets an ID token from
   * Google and this service checks it. A secret we never read is a secret
   * that can leak for nothing, so it is not part of the configuration.
   */
  isConfigured(): boolean {
    return Boolean(this.clientId());
  }

  async verifyIdToken(idToken: string): Promise<GoogleIdentity> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'Google sign-in is not configured. Set GOOGLE_CLIENT_ID to enable it.',
      );
    }

    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
    );
    if (!res.ok) {
      throw new ServiceUnavailableException(
        'Google rejected that sign-in token.',
      );
    }

    const claims = (await res.json()) as {
      sub?: string;
      email?: string;
      email_verified?: string | boolean;
      name?: string;
      aud?: string;
    };

    if (claims.aud !== this.value('GOOGLE_CLIENT_ID')) {
      throw new ServiceUnavailableException(
        'That token was issued for a different client.',
      );
    }

    return {
      sub: claims.sub ?? '',
      email: claims.email ?? '',
      emailVerified:
        claims.email_verified === true || claims.email_verified === 'true',
      name: claims.name,
    };
  }
}
