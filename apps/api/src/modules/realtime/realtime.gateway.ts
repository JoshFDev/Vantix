import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { JwtPayload } from '../auth/auth.types';

interface AuthenticatedSocket extends Socket {
  data: {
    userId?: string;
    organizationId?: string;
    email?: string;
  };
}

@WebSocketGateway({
  cors: { origin: true },
  namespace: '/realtime',
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  private readonly server!: Server;

  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async handleConnection(client: AuthenticatedSocket): Promise<void> {
    try {
      const token = this.extractToken(client);
      if (!token) {
        client.disconnect(true);
        return;
      }

      const payload = await this.jwt.verifyAsync<JwtPayload>(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });
      if (payload.type !== 'access' || !payload.organizationId) {
        client.disconnect(true);
        return;
      }

      client.data.userId = payload.sub;
      client.data.organizationId = payload.organizationId;
      client.data.email = payload.email;

      const room = this.organizationRoom(payload.organizationId);
      await client.join(room);
      this.logger.debug(
        `Realtime client connected user=${payload.sub} org=${payload.organizationId}`,
      );
    } catch {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: AuthenticatedSocket): void {
    this.logger.debug(`Realtime client disconnected user=${client.data.userId ?? 'unknown'}`);
  }

  emitToOrganization(organizationId: string, event: string, payload: unknown): void {
    if (!this.server) return;
    this.server.to(this.organizationRoom(organizationId)).emit(event, payload);
  }

  private organizationRoom(organizationId: string): string {
    return `org:${organizationId}`;
  }

  private extractToken(client: Socket): string | null {
    const authToken = client.handshake.auth?.token;
    if (typeof authToken === 'string' && authToken.trim()) {
      return authToken.trim();
    }

    const header = client.handshake.headers.authorization;
    if (typeof header === 'string' && header.startsWith('Bearer ')) {
      return header.slice('Bearer '.length).trim();
    }

    return null;
  }
}
