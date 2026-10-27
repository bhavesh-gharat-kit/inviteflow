-- AlterTable
ALTER TABLE `campaigns` ADD COLUMN `is_follow_up` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `sequences` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(150) NOT NULL,
    `description` VARCHAR(500) NULL,
    `campaign_id` VARCHAR(191) NULL,
    `event_id` VARCHAR(191) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT false,
    `max_follow_ups` INTEGER NOT NULL DEFAULT 3,
    `created_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `sequences_name_key`(`name`),
    INDEX `sequences_is_active_idx`(`is_active`),
    INDEX `sequences_campaign_id_idx`(`campaign_id`),
    INDEX `sequences_event_id_idx`(`event_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sequence_steps` (
    `id` VARCHAR(191) NOT NULL,
    `sequence_id` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL,
    `offset_days` INTEGER NOT NULL,
    `condition` ENUM('ALWAYS', 'NO_OPEN', 'NO_CLICK', 'NO_RSVP') NOT NULL DEFAULT 'ALWAYS',
    `template_id` VARCHAR(191) NOT NULL,
    `campaign_id` VARCHAR(191) NULL,

    UNIQUE INDEX `sequence_steps_campaign_id_key`(`campaign_id`),
    INDEX `sequence_steps_template_id_idx`(`template_id`),
    UNIQUE INDEX `sequence_steps_sequence_id_position_key`(`sequence_id`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sequence_enrollments` (
    `id` VARCHAR(191) NOT NULL,
    `sequence_id` VARCHAR(191) NOT NULL,
    `contact_id` VARCHAR(191) NOT NULL,
    `current_step` INTEGER NOT NULL DEFAULT 0,
    `next_run_at` DATETIME(3) NOT NULL,
    `status` ENUM('ACTIVE', 'STOPPED') NOT NULL DEFAULT 'ACTIVE',
    `stopped_reason` ENUM('UNSUBSCRIBED', 'SUPPRESSED', 'BOUNCED', 'DELIVERY_FAILED', 'RSVP', 'FINISHED', 'MAX_FOLLOWUPS', 'CONTACT_UNAVAILABLE', 'MANUAL') NULL,
    `stopped_at` DATETIME(3) NULL,
    `steps_enqueued` INTEGER NOT NULL DEFAULT 0,
    `steps_skipped` INTEGER NOT NULL DEFAULT 0,
    `source` VARCHAR(16) NOT NULL DEFAULT 'manual',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `sequence_enrollments_status_next_run_at_idx`(`status`, `next_run_at`),
    INDEX `sequence_enrollments_contact_id_idx`(`contact_id`),
    UNIQUE INDEX `sequence_enrollments_sequence_id_contact_id_key`(`sequence_id`, `contact_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `campaigns_is_follow_up_idx` ON `campaigns`(`is_follow_up`);

-- AddForeignKey
ALTER TABLE `sequences` ADD CONSTRAINT `sequences_campaign_id_fkey` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sequences` ADD CONSTRAINT `sequences_event_id_fkey` FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sequences` ADD CONSTRAINT `sequences_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sequence_steps` ADD CONSTRAINT `sequence_steps_sequence_id_fkey` FOREIGN KEY (`sequence_id`) REFERENCES `sequences`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sequence_steps` ADD CONSTRAINT `sequence_steps_template_id_fkey` FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sequence_steps` ADD CONSTRAINT `sequence_steps_campaign_id_fkey` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sequence_enrollments` ADD CONSTRAINT `sequence_enrollments_sequence_id_fkey` FOREIGN KEY (`sequence_id`) REFERENCES `sequences`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sequence_enrollments` ADD CONSTRAINT `sequence_enrollments_contact_id_fkey` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
