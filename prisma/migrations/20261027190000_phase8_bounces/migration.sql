-- AlterTable
ALTER TABLE `messages` ADD COLUMN `bounce_type` ENUM('HARD', 'SOFT', 'AUTO_REPLY', 'UNKNOWN') NULL,
    ADD COLUMN `bounced_at` DATETIME(3) NULL,
    ADD COLUMN `smtp_message_id` VARCHAR(255) NULL;

-- CreateTable
CREATE TABLE `bounces` (
    `id` VARCHAR(191) NOT NULL,
    `email` VARCHAR(190) NOT NULL,
    `type` ENUM('HARD', 'SOFT', 'AUTO_REPLY', 'UNKNOWN') NOT NULL,
    `matched_by` ENUM('MESSAGE_ID', 'HEADER_ID', 'RECIPIENT', 'NONE') NOT NULL,
    `status_code` VARCHAR(16) NULL,
    `smtp_code` INTEGER NULL,
    `action` VARCHAR(16) NULL,
    `diagnostic` VARCHAR(1000) NULL,
    `reporting_mta` VARCHAR(190) NULL,
    `format` VARCHAR(16) NOT NULL,
    `message_id` INTEGER NULL,
    `campaign_id` VARCHAR(191) NULL,
    `suppressed` BOOLEAN NOT NULL DEFAULT false,
    `soft_count` INTEGER NULL,
    `fingerprint` VARCHAR(64) NOT NULL,
    `mailbox` VARCHAR(190) NOT NULL,
    `source_uid` BIGINT NULL,
    `source_message_id` VARCHAR(255) NULL,
    `subject` VARCHAR(400) NULL,
    `received_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `bounces_fingerprint_key`(`fingerprint`),
    INDEX `bounces_email_idx`(`email`),
    INDEX `bounces_type_received_at_idx`(`type`, `received_at`),
    INDEX `bounces_campaign_id_type_idx`(`campaign_id`, `type`),
    INDEX `bounces_message_id_idx`(`message_id`),
    INDEX `bounces_received_at_idx`(`received_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `mailbox_cursors` (
    `id` VARCHAR(191) NOT NULL,
    `mailbox` VARCHAR(190) NOT NULL,
    `uid_validity` BIGINT NULL,
    `last_uid` BIGINT NOT NULL DEFAULT 0,
    `last_polled_at` DATETIME(3) NULL,
    `last_error` VARCHAR(500) NULL,
    `messages_seen` INTEGER NOT NULL DEFAULT 0,
    `bounces_found` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `mailbox_cursors_mailbox_key`(`mailbox`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `messages_smtp_message_id_key` ON `messages`(`smtp_message_id`);

-- CreateIndex
CREATE INDEX `messages_campaign_id_bounced_at_idx` ON `messages`(`campaign_id`, `bounced_at`);

-- CreateIndex
CREATE INDEX `messages_email_status_sent_at_idx` ON `messages`(`email`, `status`, `sent_at`);

-- AddForeignKey
ALTER TABLE `bounces` ADD CONSTRAINT `bounces_message_id_fkey` FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `bounces` ADD CONSTRAINT `bounces_campaign_id_fkey` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

