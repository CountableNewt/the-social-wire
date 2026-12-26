export type LatrGatewayCredentialAuthMode =
  | "split-developer"
  | "official-client"
  | "none";

export type LatrGatewayCredentialProbe = {
  ok: boolean;
  status: number;
  code?: string;
  message?: string;
  interpretation: string;
};

export type LatrGatewayCredentialDiagnostics = {
  appEnv: string;
  upstreamBaseUrl: string;
  authMode: LatrGatewayCredentialAuthMode;
  /** Configured client id (not secret). */
  clientId: string | null;
  apiKeyPresent: boolean;
  /** Redacted placeholder when a developer key is configured. */
  apiKeyHint: string | null;
  officialCredentialPresent: boolean;
  officialCredentialLength: number | null;
  envPresent: {
    LATR_GATEWAY_CLIENT_ID: boolean;
    LATR_GATEWAY_API_KEY: boolean;
    LATR_GATEWAY_CLIENT_CREDENTIAL: boolean;
    LATR_GATEWAY_OFFICIAL_CLIENT_CREDENTIALS: boolean;
    LATR_GATEWAY_URL: boolean;
    NEXT_PUBLIC_LATR_GATEWAY_URL: boolean;
  };
  warnings: string[];
  probe: LatrGatewayCredentialProbe;
  helpText: string;
};
