import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ApiKeysService } from "../../api-keys/api-keys.service";
import { ApiKeyScope } from "../../api-keys/api-keys.types";
import { throttlerConfig } from "../../config/rate-limit.config";
import { REQUIRED_SCOPES_KEY } from "../decorators/require-scopes.decorator";

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const rawKey: string | undefined = request.headers["x-api-key"];

    const requiredScopes =
      this.reflector.getAllAndOverride<ApiKeyScope[]>(REQUIRED_SCOPES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    if (!rawKey) {
      if (requiredScopes.length > 0) {
        throw new UnauthorizedException({
          error: "API_KEY_REQUIRED",
          message: "An API key is required for this endpoint",
        });
      }
      return true;
    }

    const clientContext = {
      ipAddress: request.ip ?? request.socket?.remoteAddress,
      userAgent: request.headers["user-agent"],
    };
    const result = await this.apiKeysService.validateKey(rawKey, clientContext);

    if (!result) {
      throw new UnauthorizedException({
        error: "INVALID_API_KEY",
        message: "API key is invalid",
      });
    }

    const { record, hasScope } = result;
    const headerOrg = request.organizationContext?.organizationId;

    if (headerOrg && record.organization_id && headerOrg !== record.organization_id) {
      throw new ForbiddenException({
        error: "ORGANIZATION_MISMATCH",
        message: "API key is not scoped to the requested organization",
      });
    }

    if (this.apiKeysService.isOverQuota(record)) {
      throw new ForbiddenException({
        error: "QUOTA_EXCEEDED",
        message: "Monthly request quota exceeded",
      });
    }

    // Check required scopes declared on the handler/controller via @RequireScopes()
    for (const scope of requiredScopes) {
      if (!hasScope(scope)) {
        this.apiKeysService.recordScopeDenial(record.id, clientContext);
        throw new ForbiddenException({
          error: "INSUFFICIENT_SCOPE",
          message: `API key missing required scope: ${scope}`,
        });
      }
    }

    request.apiKey = {
      id: record.id,
      name: record.name,
      scopes: record.scopes,
      rateLimit: throttlerConfig.groups.authenticated.sustained.limit,
      organization_id: record.organization_id,
    };

    request.organizationContext = {
      organizationId: headerOrg ?? record.organization_id ?? undefined,
      role: record.scopes.includes("admin") ? "admin" : "member",
    };

    return true;
  }
}
