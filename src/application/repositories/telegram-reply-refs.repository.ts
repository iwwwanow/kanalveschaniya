// Where to answer the user about a job — used by the presentation handlers and by the outgoing
// NotifierPort/ResourceCachePort adapters, i.e. by two layers. Therefore the contract lives here,
// in the layer both may import (arch-uc-04/05); the SQLite implementation is in
// infrastructure/repositories.
//
// messageId: number | null — legacy queue rows and playlist entries have a chat to answer in, but
// no concrete source message.
export interface TelegramReplyRef {
  jobId: number;
  chatId: number;
  messageId: number | null;
}

export interface TelegramReplyRefsRepository {
  save(jobId: number, chatId: number, messageId: number | null): Promise<void>;
  get(jobId: number): Promise<TelegramReplyRef | null>;
}
