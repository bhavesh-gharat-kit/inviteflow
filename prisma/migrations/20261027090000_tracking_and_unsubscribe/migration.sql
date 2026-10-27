-- AlterTable
ALTER TABLE `messages` ADD COLUMN `tracking_token` VARCHAR(32) NULL;

-- CreateTable
CREATE TABLE `tracked_links` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `campaign_id` VARCHAR(191) NOT NULL,
    `slug` VARCHAR(16) NOT NULL,
    `original_url` TEXT NOT NULL,
    `url_hash` CHAR(64) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `tracked_links_campaign_id_slug_key`(`campaign_id`, `slug`),
    UNIQUE INDEX `tracked_links_campaign_id_url_hash_key`(`campaign_id`, `url_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `link_clicks` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `link_id` INTEGER NOT NULL,
    `message_id` INTEGER NOT NULL,
    `user_agent` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `link_clicks_link_id_idx`(`link_id`),
    INDEX `link_clicks_message_id_idx`(`message_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `unsubscribe_tokens` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `token` VARCHAR(32) NOT NULL,
    `email` VARCHAR(190) NOT NULL,
    `message_id` INTEGER NULL,
    `campaign_id` VARCHAR(191) NULL,
    `used_at` DATETIME(3) NULL,
    `resubscribed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `unsubscribe_tokens_token_key`(`token`),
    UNIQUE INDEX `unsubscribe_tokens_message_id_key`(`message_id`),
    INDEX `unsubscribe_tokens_campaign_id_used_at_idx`(`campaign_id`, `used_at`),
    INDEX `unsubscribe_tokens_email_idx`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `messages_tracking_token_key` ON `messages`(`tracking_token`);

-- AddForeignKey
ALTER TABLE `tracked_links` ADD CONSTRAINT `tracked_links_campaign_id_fkey` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `link_clicks` ADD CONSTRAINT `link_clicks_link_id_fkey` FOREIGN KEY (`link_id`) REFERENCES `tracked_links`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `link_clicks` ADD CONSTRAINT `link_clicks_message_id_fkey` FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `unsubscribe_tokens` ADD CONSTRAINT `unsubscribe_tokens_message_id_fkey` FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `unsubscribe_tokens` ADD CONSTRAINT `unsubscribe_tokens_campaign_id_fkey` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

