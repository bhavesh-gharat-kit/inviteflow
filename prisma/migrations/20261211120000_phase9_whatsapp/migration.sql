-- AlterTable
ALTER TABLE `contacts` ADD COLUMN `phone_e164` VARCHAR(20) NULL;

-- CreateTable
CREATE TABLE `wa_templates` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(512) NOT NULL,
    `language` VARCHAR(10) NOT NULL,
    `category` ENUM('MARKETING', 'UTILITY', 'AUTHENTICATION') NOT NULL DEFAULT 'MARKETING',
    `status` ENUM('LOCAL', 'PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED') NOT NULL DEFAULT 'LOCAL',
    `meta_id` VARCHAR(64) NULL,
    `header_format` ENUM('NONE', 'TEXT', 'IMAGE', 'DOCUMENT', 'VIDEO') NOT NULL DEFAULT 'NONE',
    `header_text` VARCHAR(120) NULL,
    `body_text` TEXT NOT NULL,
    `footer_text` VARCHAR(120) NULL,
    `buttons` JSON NULL,
    `components` JSON NULL,
    `param_map` JSON NOT NULL,
    `header_param_map` JSON NULL,
    `rejected_reason` VARCHAR(500) NULL,
    `quality_score` VARCHAR(20) NULL,
    `synced_at` DATETIME(3) NULL,
    `updated_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `wa_templates_meta_id_key`(`meta_id`),
    INDEX `wa_templates_status_idx`(`status`),
    INDEX `wa_templates_category_idx`(`category`),
    UNIQUE INDEX `wa_templates_name_language_key`(`name`, `language`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wa_campaigns` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(200) NOT NULL,
    `template_id` VARCHAR(191) NOT NULL,
    `event_id` VARCHAR(191) NULL,
    `status` ENUM('DRAFT', 'SCHEDULED', 'SENDING', 'PAUSED', 'COMPLETED', 'CANCELLED', 'FAILED') NOT NULL DEFAULT 'DRAFT',
    `header_media_url` VARCHAR(1000) NULL,
    `button_param_map` JSON NULL,
    `is_test_mode` BOOLEAN NOT NULL DEFAULT false,
    `throttle_overrides` JSON NULL,
    `total_recipients` INTEGER NOT NULL DEFAULT 0,
    `scheduled_at` DATETIME(3) NULL,
    `started_at` DATETIME(3) NULL,
    `completed_at` DATETIME(3) NULL,
    `paused_at` DATETIME(3) NULL,
    `created_by_id` VARCHAR(191) NULL,
    `launched_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `wa_campaigns_status_idx`(`status`),
    INDEX `wa_campaigns_status_scheduled_at_idx`(`status`, `scheduled_at`),
    INDEX `wa_campaigns_template_id_idx`(`template_id`),
    INDEX `wa_campaigns_event_id_idx`(`event_id`),
    INDEX `wa_campaigns_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wa_campaign_lists` (
    `campaign_id` VARCHAR(191) NOT NULL,
    `list_id` VARCHAR(191) NOT NULL,

    INDEX `wa_campaign_lists_list_id_idx`(`list_id`),
    PRIMARY KEY (`campaign_id`, `list_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wa_messages` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `campaign_id` VARCHAR(191) NOT NULL,
    `contact_id` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(20) NOT NULL,
    `status` ENUM('PENDING', 'CLAIMED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SKIPPED') NOT NULL DEFAULT 'PENDING',
    `priority` INTEGER NOT NULL DEFAULT 100,
    `wamid` VARCHAR(128) NULL,
    `params` JSON NULL,
    `claimed_by` VARCHAR(64) NULL,
    `claimed_at` DATETIME(3) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `next_attempt_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `sent_at` DATETIME(3) NULL,
    `delivered_at` DATETIME(3) NULL,
    `read_at` DATETIME(3) NULL,
    `failed_at` DATETIME(3) NULL,
    `error_code` INTEGER NULL,
    `error` VARCHAR(1000) NULL,
    `diverted_to` VARCHAR(20) NULL,
    `conversation_id` VARCHAR(128) NULL,
    `pricing_category` VARCHAR(40) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `wa_messages_wamid_key`(`wamid`),
    INDEX `wa_messages_status_priority_id_idx`(`status`, `priority`, `id`),
    INDEX `wa_messages_campaign_id_status_priority_id_idx`(`campaign_id`, `status`, `priority`, `id`),
    INDEX `wa_messages_status_claimed_at_idx`(`status`, `claimed_at`),
    INDEX `wa_messages_claimed_by_idx`(`claimed_by`),
    INDEX `wa_messages_campaign_id_sent_at_idx`(`campaign_id`, `sent_at`),
    INDEX `wa_messages_contact_id_idx`(`contact_id`),
    INDEX `wa_messages_phone_status_sent_at_idx`(`phone`, `status`, `sent_at`),
    UNIQUE INDEX `wa_messages_campaign_id_contact_id_key`(`campaign_id`, `contact_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wa_status_events` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `wamid` VARCHAR(128) NOT NULL,
    `status` ENUM('PENDING', 'CLAIMED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SKIPPED') NOT NULL,
    `message_id` INTEGER NULL,
    `occurred_at` DATETIME(3) NOT NULL,
    `error_code` INTEGER NULL,
    `error` VARCHAR(1000) NULL,
    `payload` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `wa_status_events_message_id_idx`(`message_id`),
    INDEX `wa_status_events_occurred_at_idx`(`occurred_at`),
    UNIQUE INDEX `wa_status_events_wamid_status_key`(`wamid`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wa_opt_outs` (
    `id` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(20) NOT NULL,
    `reason` ENUM('STOP_REPLY', 'MANUAL', 'UNDELIVERABLE', 'IMPORT') NOT NULL,
    `note` VARCHAR(500) NULL,
    `inbound_id` VARCHAR(128) NULL,
    `created_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `wa_opt_outs_phone_key`(`phone`),
    INDEX `wa_opt_outs_reason_idx`(`reason`),
    INDEX `wa_opt_outs_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wa_inbound_messages` (
    `wamid` VARCHAR(128) NOT NULL,
    `phone` VARCHAR(20) NOT NULL,
    `contact_id` VARCHAR(191) NULL,
    `type` VARCHAR(30) NOT NULL,
    `body` TEXT NULL,
    `is_opt_out` BOOLEAN NOT NULL DEFAULT false,
    `received_at` DATETIME(3) NOT NULL,
    `payload` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `wa_inbound_messages_phone_received_at_idx`(`phone`, `received_at`),
    INDEX `wa_inbound_messages_contact_id_idx`(`contact_id`),
    INDEX `wa_inbound_messages_is_opt_out_idx`(`is_opt_out`),
    PRIMARY KEY (`wamid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `contacts_phone_e164_idx` ON `contacts`(`phone_e164`);

-- AddForeignKey
ALTER TABLE `wa_templates` ADD CONSTRAINT `wa_templates_updated_by_id_fkey` FOREIGN KEY (`updated_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wa_campaigns` ADD CONSTRAINT `wa_campaigns_template_id_fkey` FOREIGN KEY (`template_id`) REFERENCES `wa_templates`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wa_campaigns` ADD CONSTRAINT `wa_campaigns_event_id_fkey` FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wa_campaigns` ADD CONSTRAINT `wa_campaigns_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wa_campaigns` ADD CONSTRAINT `wa_campaigns_launched_by_id_fkey` FOREIGN KEY (`launched_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wa_campaign_lists` ADD CONSTRAINT `wa_campaign_lists_campaign_id_fkey` FOREIGN KEY (`campaign_id`) REFERENCES `wa_campaigns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wa_campaign_lists` ADD CONSTRAINT `wa_campaign_lists_list_id_fkey` FOREIGN KEY (`list_id`) REFERENCES `contact_lists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wa_messages` ADD CONSTRAINT `wa_messages_campaign_id_fkey` FOREIGN KEY (`campaign_id`) REFERENCES `wa_campaigns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wa_messages` ADD CONSTRAINT `wa_messages_contact_id_fkey` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wa_status_events` ADD CONSTRAINT `wa_status_events_message_id_fkey` FOREIGN KEY (`message_id`) REFERENCES `wa_messages`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wa_opt_outs` ADD CONSTRAINT `wa_opt_outs_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `wa_inbound_messages` ADD CONSTRAINT `wa_inbound_messages_contact_id_fkey` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
