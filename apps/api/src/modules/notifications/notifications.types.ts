export interface NotificationDispatchJob {
  organizationId: string;
  type: string;
  recipientUserId?: string;
  payload: Record<string, unknown>;
}
