import { MembershipRole } from '@prisma/client';

export type TokenType = 'access' | 'refresh';

export interface JwtPayload {
  sub: string;
  email: string;
  organizationId: string;
  role: MembershipRole;
  type: TokenType;
  jti?: string;
}

export interface AuthUser {
  userId: string;
  email: string;
  organizationId: string;
  role: MembershipRole;
}
