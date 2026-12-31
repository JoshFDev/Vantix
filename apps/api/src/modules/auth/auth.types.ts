export type TokenType = 'access' | 'refresh';

export interface JwtPayload {
  sub: string;
  email: string;
  organizationId: string;
  role: string;
  type: TokenType;
  jti?: string;
}

export interface AuthUser {
  userId: string;
  email: string;
  organizationId: string;
  role: string;
}
