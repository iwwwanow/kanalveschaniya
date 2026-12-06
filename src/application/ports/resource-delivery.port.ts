import type { Resource } from "../../domain";
import type { ResourceStorePort } from "./resource-store.port";

// Раздать уже сохранённый трек пользователю через backend, где он лежит. Не обобщается на
// произвольный store (fs не может "доставить" файл — доставка всё равно идёт через
// Telegram), поэтому это отдельный контракт, а не часть ResourceStorePort.
// opaque jobId, НЕ chatId/messageId — реализация сама резолвит адрес доставки.
export interface DeliveryPort {
  deliver(resource: Resource, jobId: number): Promise<void>;
}

// Стор, который умеет и хранить, и раздавать. deliver() надо звать у того же стора, где
// find() нашёл трек — поэтому application получает такие сторы отдельным списком (caches),
// а не угадывает по форме объекта в общем массиве.
export interface ResourceCachePort extends ResourceStorePort, DeliveryPort {}
