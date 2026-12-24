import { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { budgetFor, DbQueryProfile, dbQueryBudgetStore } from './db-query-budget';

/**
 * Runs a route handler inside a database query budget so every Supabase request it
 * makes is bounded by the profile's timeout and labelled with module/operation.
 */
export class DbQueryBudgetInterceptor implements NestInterceptor {
  constructor(
    private readonly moduleName: string,
    private readonly profile: DbQueryProfile,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const operation = `${context.getClass().name}.${context.getHandler().name}`;
    const budget = budgetFor(this.moduleName, operation, this.profile);
    return new Observable((subscriber) => {
      const subscription = dbQueryBudgetStore.run(budget, () => next.handle().subscribe(subscriber));
      return () => subscription.unsubscribe();
    });
  }
}
