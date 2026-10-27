-- CreateTable
CREATE TABLE `contacts` (
    `id` VARCHAR(191) NOT NULL,
    `email` VARCHAR(190) NULL,
    `identity_key` VARCHAR(40) NULL,
    `name` VARCHAR(190) NULL,
    `organisation` VARCHAR(255) NULL,
    `phone` VARCHAR(60) NULL,
    `city` VARCHAR(120) NULL,
    `state` VARCHAR(120) NULL,
    `type` VARCHAR(120) NULL,
    `website` VARCHAR(500) NULL,
    `source` VARCHAR(120) NULL,
    `custom_fields` JSON NULL,
    `status` ENUM('ACTIVE', 'ARCHIVED') NOT NULL DEFAULT 'ACTIVE',
    `import_batch_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `contacts_email_key`(`email`),
    UNIQUE INDEX `contacts_identity_key_key`(`identity_key`),
    INDEX `contacts_import_batch_id_idx`(`import_batch_id`),
    INDEX `contacts_organisation_idx`(`organisation`),
    INDEX `contacts_name_idx`(`name`),
    INDEX `contacts_state_city_idx`(`state`, `city`),
    INDEX `contacts_type_idx`(`type`),
    INDEX `contacts_source_idx`(`source`),
    INDEX `contacts_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `contact_lists` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(150) NOT NULL,
    `description` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `contact_lists_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `contact_list_members` (
    `list_id` VARCHAR(191) NOT NULL,
    `contact_id` VARCHAR(191) NOT NULL,
    `import_batch_id` VARCHAR(191) NULL,
    `added_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `contact_list_members_contact_id_idx`(`contact_id`),
    INDEX `contact_list_members_import_batch_id_idx`(`import_batch_id`),
    PRIMARY KEY (`list_id`, `contact_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `suppressions` (
    `id` VARCHAR(191) NOT NULL,
    `email` VARCHAR(190) NOT NULL,
    `reason` ENUM('UNSUBSCRIBED', 'BOUNCED', 'COMPLAINED', 'MANUAL', 'INVALID') NOT NULL,
    `note` VARCHAR(500) NULL,
    `created_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `suppressions_email_key`(`email`),
    INDEX `suppressions_reason_idx`(`reason`),
    INDEX `suppressions_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `import_batches` (
    `id` VARCHAR(191) NOT NULL,
    `filename` VARCHAR(255) NOT NULL,
    `format` VARCHAR(10) NOT NULL,
    `storage_url` VARCHAR(1000) NOT NULL,
    `storage_path` VARCHAR(1000) NOT NULL,
    `headers` JSON NOT NULL,
    `sample_rows` JSON NOT NULL,
    `header_signature` VARCHAR(40) NOT NULL,
    `mapping` JSON NULL,
    `list_id` VARCHAR(191) NULL,
    `status` ENUM('UPLOADED', 'IMPORTING', 'COMPLETED', 'FAILED', 'UNDONE') NOT NULL DEFAULT 'UPLOADED',
    `error` VARCHAR(1000) NULL,
    `total_rows` INTEGER NOT NULL DEFAULT 0,
    `created_count` INTEGER NOT NULL DEFAULT 0,
    `duplicate_in_file` INTEGER NOT NULL DEFAULT 0,
    `already_existing` INTEGER NOT NULL DEFAULT 0,
    `invalid_count` INTEGER NOT NULL DEFAULT 0,
    `suppressed_count` INTEGER NOT NULL DEFAULT 0,
    `created_without_email` INTEGER NOT NULL DEFAULT 0,
    `list_members_added` INTEGER NOT NULL DEFAULT 0,
    `duration_ms` INTEGER NULL,
    `created_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completed_at` DATETIME(3) NULL,
    `undone_at` DATETIME(3) NULL,

    INDEX `import_batches_status_idx`(`status`),
    INDEX `import_batches_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `import_mappings` (
    `header_signature` VARCHAR(40) NOT NULL,
    `mapping` JSON NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`header_signature`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `contacts` ADD CONSTRAINT `contacts_import_batch_id_fkey` FOREIGN KEY (`import_batch_id`) REFERENCES `import_batches`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `contact_list_members` ADD CONSTRAINT `contact_list_members_list_id_fkey` FOREIGN KEY (`list_id`) REFERENCES `contact_lists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `contact_list_members` ADD CONSTRAINT `contact_list_members_contact_id_fkey` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `suppressions` ADD CONSTRAINT `suppressions_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `import_batches` ADD CONSTRAINT `import_batches_list_id_fkey` FOREIGN KEY (`list_id`) REFERENCES `contact_lists`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `import_batches` ADD CONSTRAINT `import_batches_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
