-- CreateTable
CREATE TABLE `campaigns` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(200) NOT NULL,
    `template_id` VARCHAR(191) NOT NULL,
    `event_id` VARCHAR(191) NULL,
    `status` ENUM('DRAFT', 'SCHEDULED', 'SENDING', 'PAUSED', 'COMPLETED', 'CANCELLED', 'FAILED') NOT NULL DEFAULT 'DRAFT',
    `from_name` VARCHAR(150) NULL,
    `from_email` VARCHAR(190) NULL,
    `reply_to` VARCHAR(190) NULL,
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

    INDEX `campaigns_status_idx`(`status`),
    INDEX `campaigns_status_scheduled_at_idx`(`status`, `scheduled_at`),
    INDEX `campaigns_template_id_idx`(`template_id`),
    INDEX `campaigns_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `campaign_lists` (
    `campaign_id` VARCHAR(191) NOT NULL,
    `list_id` VARCHAR(191) NOT NULL,

    INDEX `campaign_lists_list_id_idx`(`list_id`),
    PRIMARY KEY (`campaign_id`, `list_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `messages` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `campaign_id` VARCHAR(191) NOT NULL,
    `contact_id` VARCHAR(191) NOT NULL,
    `email` VARCHAR(190) NOT NULL,
    `status` ENUM('PENDING', 'CLAIMED', 'SENT', 'FAILED', 'SKIPPED') NOT NULL DEFAULT 'PENDING',
    `priority` INTEGER NOT NULL DEFAULT 100,
    `subject` VARCHAR(400) NULL,
    `claimed_by` VARCHAR(64) NULL,
    `claimed_at` DATETIME(3) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `next_attempt_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `sent_at` DATETIME(3) NULL,
    `error` VARCHAR(1000) NULL,
    `diverted_to` VARCHAR(190) NULL,
    `opened_at` DATETIME(3) NULL,
    `open_count` INTEGER NOT NULL DEFAULT 0,
    `click_count` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `messages_status_priority_id_idx`(`status`, `priority`, `id`),
    INDEX `messages_campaign_id_status_priority_id_idx`(`campaign_id`, `status`, `priority`, `id`),
    INDEX `messages_status_claimed_at_idx`(`status`, `claimed_at`),
    INDEX `messages_claimed_by_idx`(`claimed_by`),
    INDEX `messages_campaign_id_sent_at_idx`(`campaign_id`, `sent_at`),
    INDEX `messages_contact_id_idx`(`contact_id`),
    UNIQUE INDEX `messages_campaign_id_contact_id_key`(`campaign_id`, `contact_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `send_counters` (
    `scope` VARCHAR(20) NOT NULL,
    `bucket` VARCHAR(80) NOT NULL,
    `count` INTEGER NOT NULL DEFAULT 0,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `send_counters_updated_at_idx`(`updated_at`),
    PRIMARY KEY (`scope`, `bucket`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `attachments` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `storage_url` VARCHAR(1000) NOT NULL,
    `storage_path` VARCHAR(1000) NOT NULL,
    `size` INTEGER NOT NULL,
    `mime_type` VARCHAR(150) NOT NULL,
    `provider` VARCHAR(20) NOT NULL,
    `campaign_id` VARCHAR(191) NULL,
    `uploaded_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `attachments_campaign_id_idx`(`campaign_id`),
    INDEX `attachments_uploaded_by_id_campaign_id_idx`(`uploaded_by_id`, `campaign_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `campaigns` ADD CONSTRAINT `campaigns_template_id_fkey` FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `campaigns` ADD CONSTRAINT `campaigns_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `campaigns` ADD CONSTRAINT `campaigns_launched_by_id_fkey` FOREIGN KEY (`launched_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `campaign_lists` ADD CONSTRAINT `campaign_lists_campaign_id_fkey` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `campaign_lists` ADD CONSTRAINT `campaign_lists_list_id_fkey` FOREIGN KEY (`list_id`) REFERENCES `contact_lists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `messages` ADD CONSTRAINT `messages_campaign_id_fkey` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `messages` ADD CONSTRAINT `messages_contact_id_fkey` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attachments` ADD CONSTRAINT `attachments_campaign_id_fkey` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attachments` ADD CONSTRAINT `attachments_uploaded_by_id_fkey` FOREIGN KEY (`uploaded_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
