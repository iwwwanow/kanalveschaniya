import type { Resource } from "../../domain";

export interface ResourceRepository {
  findByResourceId(resourceId: string): Promise<Resource | null>;
  save(resource: Resource): Promise<void>;
}
