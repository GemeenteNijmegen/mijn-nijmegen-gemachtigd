import { ICacheManager, VeridDisclosureClient } from '@ver-id/node-client';
import { z } from 'zod';
import { logger } from '../../../observability/Logger';
import { AuthenticationFlow } from '../AuthenticationFlow';
import { AuthenticationResult } from '../AuthenticationResult';
import { VerIdDisclosureConfig } from './VerIdConfiguration';

/**
 * Dit is de mapping die in VerID Studio is ingesteld voor deze disclosure flow, geen vast SDK-type.
 * Vandaar zelf valideren voordat we het als sessie-data vertrouwen.
 * Scopes staat apart in de Oath scope string, niet in de encoded jwt
 */
const disclosureMappingSchema = z.object({
  identifier: z.object({
    value: z.string(),
  }),
  type: z.object({
    value: z.string(),
  }),
  clientBsn: z.object({
    value: z.string(),
  }),
  kvkNumber: z.object({
    value: z.string(),
  }),
  scopes: z.object({
    value: z.array(z.string()),
  }),
  clientInitials: z.object({ // Client vanuit bsn
    value: z.string(),
  }),
  clientFamilyName: z.object({ // Client vanuit bsn
    value: z.string(),
  }),
  clientName: z.object({ // Bedrijfsnaam vanuit Kvk
    value: z.string(),
  }),
  clientDateOfBirth: z.object({ // Geboortedatum
    value: z.string().optional().nullable(),
  }).optional().nullable(),
});

export class VerIdDisclosureFlow implements AuthenticationFlow {
  private readonly client: VeridDisclosureClient;

  /**  
  * Vanaf @ver-id/node-client 0.16 is het client secret ook nodig voor start(): createSession()
  * maakt eerst een intent aan bij VerID en die controleert het secret al.
  */
  constructor(config: VerIdDisclosureConfig, cacheManager: ICacheManager, clientSecret: string) {
    this.client = new VeridDisclosureClient({
      issuerUri: config.issuerUri,
      clientId: config.clientId,
      clientSecret,
      redirectUri: config.redirectUri,
      cacheManager,
    });
  }

  async start(): Promise<string> {
    // Genereert PKCE en state, maakt een intent aan, slaat de verifier op in de cache (session)
    // en geeft de url terug waar de browser heen moet.
    const { url } = await this.client.createSession();
    return url;
  }

  async complete(callbackUrl: URL): Promise<AuthenticationResult> {
    logger.info('VerID aanroep finishSession met', { callbackUrl });
    let jwt;
    try {
      // Wisselt de code in en verifieert de handtekening van het resultaat-token.
      jwt = await this.client.finishSession({ callbackUrl });
    } catch (error) {
      logger.error('VerID finishSession mislukt', {
        name: error instanceof Error ? error.name : undefined,
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
        type: (error as { type?: string }).type,
        typeDescription: (error as { type_description?: string }).type_description,
      });
      throw error;
    }
    if (jwt.format !== 'disclosure_v1') {
      throw new Error(`Onverwacht VerID token formaat: ${jwt.format}`);
    }
    logger.info('finishSession levert jwt', { jwt });
    const mapping = disclosureMappingSchema.parse(jwt.payload.mapping);
    logger.info('Mapping aanroep gelukt', { ...mapping });
    return {
      method: 'IDWallet',
      identifier: mapping.identifier.value,
      type: mapping.type.value,
      clientBsn: mapping.clientBsn.value, // represented bsn
      kvkNumber: mapping.kvkNumber.value,
      scopes: mapping.scopes.value,
      clientInitials: mapping.clientInitials.value,
      clientFamilyName: mapping.clientFamilyName.value,
      clientName: mapping.clientName.value, // Kvk bedrijfnaam
      clientDateOfBirth: mapping.clientDateOfBirth?.value ?? undefined, // represented date of birth
    };
  }
}
