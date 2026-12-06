// users lives in data/telegram.db — a telegram concept (user_id, username), not a domain entity,
// but the presentation handlers write it, so the contract lives in the layer presentation may
// import (arch-uc-05). The SQLite implementation is in infrastructure/repositories.
export interface TelegramUsersRepository {
  upsert(userId: number, username: string | null): Promise<void>;
}
