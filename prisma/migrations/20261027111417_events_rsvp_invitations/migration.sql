-- AlterTable
ALTER TABLE `attachments` ADD COLUMN `rsvp_response_id` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `events` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(200) NOT NULL,
    `type` ENUM('HACKATHON', 'TOURNAMENT', 'WEBINAR', 'SEMINAR', 'CUSTOM') NOT NULL DEFAULT 'CUSTOM',
    `description` TEXT NULL,
    `starts_at` DATETIME(3) NOT NULL,
    `ends_at` DATETIME(3) NULL,
    `venue` VARCHAR(255) NULL,
    `city` VARCHAR(120) NULL,
    `capacity` INTEGER NULL,
    `registration_deadline` DATETIME(3) NULL,
    `banner_url` VARCHAR(1000) NULL,
    `banner_path` VARCHAR(1000) NULL,
    `form_schema` JSON NOT NULL,
    `slug` VARCHAR(120) NOT NULL,
    `created_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `events_slug_key`(`slug`),
    INDEX `events_starts_at_idx`(`starts_at`),
    INDEX `events_type_idx`(`type`),
    INDEX `events_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `invitations` (
    `id` VARCHAR(191) NOT NULL,
    `event_id` VARCHAR(191) NOT NULL,
    `contact_id` VARCHAR(191) NOT NULL,
    `token` VARCHAR(32) NOT NULL,
    `status` ENUM('INVITED', 'VIEWED', 'ACCEPTED', 'DECLINED', 'WAITLISTED') NOT NULL DEFAULT 'INVITED',
    `campaign_id` VARCHAR(191) NULL,
    `viewed_at` DATETIME(3) NULL,
    `responded_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `invitations_token_key`(`token`),
    INDEX `invitations_event_id_status_idx`(`event_id`, `status`),
    INDEX `invitations_contact_id_idx`(`contact_id`),
    INDEX `invitations_campaign_id_idx`(`campaign_id`),
    UNIQUE INDEX `invitations_event_id_contact_id_key`(`event_id`, `contact_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `rsvp_responses` (
    `id` VARCHAR(191) NOT NULL,
    `invitation_id` VARCHAR(191) NOT NULL,
    `answers` JSON NOT NULL,
    `team_name` VARCHAR(200) NULL,
    `participant_count` INTEGER NULL,
    `submitted_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `rsvp_responses_invitation_id_key`(`invitation_id`),
    INDEX `rsvp_responses_submitted_at_idx`(`submitted_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `rate_limits` (
    `scope` VARCHAR(24) NOT NULL,
    `bucket` VARCHAR(190) NOT NULL,
    `count` INTEGER NOT NULL DEFAULT 0,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `rate_limits_updated_at_idx`(`updated_at`),
    PRIMARY KEY (`scope`, `bucket`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `attachments_rsvp_response_id_idx` ON `attachments`(`rsvp_response_id`);

-- CreateIndex
CREATE INDEX `campaigns_event_id_idx` ON `campaigns`(`event_id`);

-- AddForeignKey
ALTER TABLE `campaigns` ADD CONSTRAINT `campaigns_event_id_fkey` FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attachments` ADD CONSTRAINT `attachments_rsvp_response_id_fkey` FOREIGN KEY (`rsvp_response_id`) REFERENCES `rsvp_responses`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `events` ADD CONSTRAINT `events_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `invitations` ADD CONSTRAINT `invitations_event_id_fkey` FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `invitations` ADD CONSTRAINT `invitations_contact_id_fkey` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `rsvp_responses` ADD CONSTRAINT `rsvp_responses_invitation_id_fkey` FOREIGN KEY (`invitation_id`) REFERENCES `invitations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
