import { Request } from 'express';
import admin from 'firebase-admin';

export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: any;
  };
}

export interface PaginationQuery {
  page?: number;
  limit?: number;
  cursor?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  total?: number;
  nextCursor?: string;
  hasMore: boolean;
}

export interface AuthenticatedUser {
  uid: string;
  email?: string;
  displayName?: string;
  roles?: string[];
}

export interface ProjectContext {
  projectId: string;
  /** Canonical project role resolved by the authorization middleware. */
  role: 'OWNER' | 'REVIEWER' | 'VIEWER';
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
  projectContext?: ProjectContext;
}
