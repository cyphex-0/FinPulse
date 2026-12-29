CREATE TABLE `app_preferences` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`currency_symbol` text NOT NULL,
	`grouping_mode` text NOT NULL,
	`hide_whole_decimals` integer NOT NULL,
	`timezone` text NOT NULL,
	`preset_amounts_paisa` text NOT NULL,
	`micro_leakage_threshold_paisa` integer NOT NULL,
	`micro_leakage_mode` text NOT NULL,
	`show_all_time_savings_on_home` integer NOT NULL,
	`include_direct_repayments_in_monthly_savings` integer NOT NULL,
	`daily_check_in_enabled` integer NOT NULL,
	`daily_check_in_time` text NOT NULL,
	`upcoming_bill_reminder_days` integer NOT NULL,
	`tuition_reminder_enabled` integer NOT NULL,
	`weekly_backup_reminder_enabled` integer NOT NULL,
	`theme` text NOT NULL,
	`dismissed_review_months` text NOT NULL,
	CONSTRAINT "chk_app_preferences_grouping" CHECK("app_preferences"."grouping_mode" IN ('western', 'lakh_crore')),
	CONSTRAINT "chk_app_preferences_micro_mode" CHECK("app_preferences"."micro_leakage_mode" IN ('want_only', 'all')),
	CONSTRAINT "chk_app_preferences_theme" CHECK("app_preferences"."theme" IN ('system', 'light', 'dark'))
);
--> statement-breakpoint
CREATE INDEX `idx_app_preferences_sync_seq_id` ON `app_preferences` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_app_preferences_deleted_at` ON `app_preferences` (`deleted_at`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`name` text NOT NULL,
	`parent_id` text,
	`role` text NOT NULL,
	`icon` text NOT NULL,
	`color` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`monthly_cap_paisa` integer,
	`pin_to_home` integer DEFAULT false NOT NULL,
	`is_archived` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`parent_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_categories_role" CHECK("categories"."role" IN ('expense', 'income', 'savings_investment'))
);
--> statement-breakpoint
CREATE INDEX `idx_categories_sync_seq_id` ON `categories` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_categories_deleted_at` ON `categories` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_categories_parent_id` ON `categories` (`parent_id`);--> statement-breakpoint
CREATE TABLE `category_reallocations` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`month_key` text NOT NULL,
	`from_sub_category_id` text NOT NULL,
	`to_sub_category_id` text NOT NULL,
	`amount_paisa` integer NOT NULL,
	`note` text,
	FOREIGN KEY (`from_sub_category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_sub_category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_category_reallocations_amount_positive" CHECK("category_reallocations"."amount_paisa" > 0),
	CONSTRAINT "chk_category_reallocations_distinct_cats" CHECK("category_reallocations"."from_sub_category_id" <> "category_reallocations"."to_sub_category_id")
);
--> statement-breakpoint
CREATE INDEX `idx_category_reallocations_sync_seq_id` ON `category_reallocations` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_category_reallocations_deleted_at` ON `category_reallocations` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_category_reallocations_month_deleted_at` ON `category_reallocations` (`month_key`,`deleted_at`);--> statement-breakpoint
CREATE TABLE `contacts` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`name` text NOT NULL,
	`direction` text NOT NULL,
	`due_date` text,
	`note` text,
	`is_archived` integer DEFAULT false NOT NULL,
	CONSTRAINT "chk_contacts_direction" CHECK("contacts"."direction" IN ('receivable', 'payable'))
);
--> statement-breakpoint
CREATE INDEX `idx_contacts_sync_seq_id` ON `contacts` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_contacts_deleted_at` ON `contacts` (`deleted_at`);--> statement-breakpoint
CREATE TABLE `debt_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`contact_id` text NOT NULL,
	`event_type` text NOT NULL,
	`amount_paisa` integer NOT NULL,
	`date` text NOT NULL,
	`wallet_id` text,
	`linked_transaction_id` text,
	`counts_toward_monthly_savings` integer,
	`note` text,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`wallet_id`) REFERENCES `wallets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`linked_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_debt_entries_event_type" CHECK("debt_entries"."event_type" IN ('new_with_wallet', 'old_existing_due', 'repayment')),
	CONSTRAINT "chk_debt_entries_amount_positive" CHECK("debt_entries"."amount_paisa" > 0)
);
--> statement-breakpoint
CREATE INDEX `idx_debt_entries_sync_seq_id` ON `debt_entries` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_debt_entries_deleted_at` ON `debt_entries` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_debt_entries_contact_deleted_at` ON `debt_entries` (`contact_id`,`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_debt_entries_wallet_id` ON `debt_entries` (`wallet_id`);--> statement-breakpoint
CREATE INDEX `idx_debt_entries_linked_tx` ON `debt_entries` (`linked_transaction_id`);--> statement-breakpoint
CREATE TABLE `drive_credentials` (
	`id` integer PRIMARY KEY NOT NULL,
	`encrypted_refresh_token` text NOT NULL,
	`encryption_iv` text NOT NULL,
	`key_version` integer DEFAULT 1 NOT NULL,
	`scope` text NOT NULL,
	`drive_folder_id` text,
	`last_backup_at` text,
	`last_backup_file_id` text,
	`last_backup_checksum` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "chk_drive_credentials_singleton" CHECK("drive_credentials"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE `monthly_goals` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`month_key` text NOT NULL,
	`base_spending_limit_paisa` integer,
	`savings_target_paisa` integer,
	`neutralization_mode` text DEFAULT 'none' NOT NULL,
	`manual_partial_neutralize_paisa` integer,
	`review_completed_at` text,
	CONSTRAINT "chk_monthly_goals_neutralization_mode" CHECK("monthly_goals"."neutralization_mode" IN ('none', 'full', 'partial', 'fresh_start'))
);
--> statement-breakpoint
CREATE INDEX `idx_monthly_goals_sync_seq_id` ON `monthly_goals` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_monthly_goals_deleted_at` ON `monthly_goals` (`deleted_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_monthly_goals_month_key` ON `monthly_goals` (`month_key`);--> statement-breakpoint
CREATE TABLE `quick_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`title` text NOT NULL,
	`kind` text NOT NULL,
	`amount_paisa` integer NOT NULL,
	`sub_category_id` text NOT NULL,
	`wallet_id` text NOT NULL,
	`necessity` text DEFAULT 'essential' NOT NULL,
	`tags` text NOT NULL,
	`note` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`sub_category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`wallet_id`) REFERENCES `wallets`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_quick_templates_kind" CHECK("quick_templates"."kind" IN ('expense', 'income')),
	CONSTRAINT "chk_quick_templates_necessity" CHECK("quick_templates"."necessity" IN ('essential', 'want')),
	CONSTRAINT "chk_quick_templates_amount_positive" CHECK("quick_templates"."amount_paisa" > 0)
);
--> statement-breakpoint
CREATE INDEX `idx_quick_templates_sync_seq_id` ON `quick_templates` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_quick_templates_deleted_at` ON `quick_templates` (`deleted_at`);--> statement-breakpoint
CREATE TABLE `recurring_occurrences` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`rule_id` text NOT NULL,
	`cycle_key` text NOT NULL,
	`scheduled_date` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`actual_amount_paisa` integer,
	`linked_transaction_id` text,
	FOREIGN KEY (`rule_id`) REFERENCES `recurring_rules`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`linked_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_recurring_occurrences_status" CHECK("recurring_occurrences"."status" IN ('pending', 'paid', 'skipped'))
);
--> statement-breakpoint
CREATE INDEX `idx_recurring_occurrences_sync_seq_id` ON `recurring_occurrences` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_recurring_occurrences_deleted_at` ON `recurring_occurrences` (`deleted_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_recurring_occurrences_rule_cycle` ON `recurring_occurrences` (`rule_id`,`cycle_key`);--> statement-breakpoint
CREATE INDEX `idx_recurring_occurrences_linked_tx` ON `recurring_occurrences` (`linked_transaction_id`);--> statement-breakpoint
CREATE TABLE `recurring_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`title` text NOT NULL,
	`amount_paisa` integer NOT NULL,
	`sub_category_id` text NOT NULL,
	`default_wallet_id` text NOT NULL,
	`frequency` text NOT NULL,
	`due_day` integer NOT NULL,
	`anchor_date` text NOT NULL,
	`mode` text DEFAULT 'reserve_manual' NOT NULL,
	`is_paused` integer DEFAULT false NOT NULL,
	`necessity` text DEFAULT 'essential' NOT NULL,
	`tags` text NOT NULL,
	`note` text,
	FOREIGN KEY (`sub_category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`default_wallet_id`) REFERENCES `wallets`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_recurring_rules_frequency" CHECK("recurring_rules"."frequency" IN ('weekly', 'monthly', 'quarterly', 'yearly')),
	CONSTRAINT "chk_recurring_rules_due_day" CHECK("recurring_rules"."due_day" >= 1 AND "recurring_rules"."due_day" <= 31),
	CONSTRAINT "chk_recurring_rules_mode" CHECK("recurring_rules"."mode" IN ('reserve_manual', 'auto_deduct')),
	CONSTRAINT "chk_recurring_rules_necessity" CHECK("recurring_rules"."necessity" IN ('essential', 'want')),
	CONSTRAINT "chk_recurring_rules_amount_positive" CHECK("recurring_rules"."amount_paisa" > 0)
);
--> statement-breakpoint
CREATE INDEX `idx_recurring_rules_sync_seq_id` ON `recurring_rules` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_recurring_rules_deleted_at` ON `recurring_rules` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_recurring_rules_sub_category_id` ON `recurring_rules` (`sub_category_id`);--> statement-breakpoint
CREATE INDEX `idx_recurring_rules_default_wallet_id` ON `recurring_rules` (`default_wallet_id`);--> statement-breakpoint
CREATE TABLE `savings_goals` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`name` text NOT NULL,
	`target_amount_paisa` integer NOT NULL,
	`allocated_amount_paisa` integer DEFAULT 0 NOT NULL,
	`target_date` text,
	`icon` text NOT NULL,
	`color` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`is_archived` integer DEFAULT false NOT NULL,
	CONSTRAINT "chk_savings_goals_target_positive" CHECK("savings_goals"."target_amount_paisa" > 0),
	CONSTRAINT "chk_savings_goals_allocated_non_neg" CHECK("savings_goals"."allocated_amount_paisa" >= 0)
);
--> statement-breakpoint
CREATE INDEX `idx_savings_goals_sync_seq_id` ON `savings_goals` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_savings_goals_deleted_at` ON `savings_goals` (`deleted_at`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`current_seq` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "chk_sync_state_singleton" CHECK("sync_state"."id" = 1),
	CONSTRAINT "chk_sync_state_non_negative" CHECK("sync_state"."current_seq" >= 0)
);
--> statement-breakpoint
CREATE TABLE `transaction_splits` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`transaction_id` text NOT NULL,
	`sub_category_id` text NOT NULL,
	`amount_paisa` integer NOT NULL,
	`necessity` text DEFAULT 'essential' NOT NULL,
	`tags` text NOT NULL,
	`note` text,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sub_category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_transaction_splits_amount_positive" CHECK("transaction_splits"."amount_paisa" > 0),
	CONSTRAINT "chk_transaction_splits_necessity" CHECK("transaction_splits"."necessity" IN ('essential', 'want'))
);
--> statement-breakpoint
CREATE INDEX `idx_transaction_splits_sync_seq_id` ON `transaction_splits` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_transaction_splits_deleted_at` ON `transaction_splits` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_transaction_splits_transaction_id` ON `transaction_splits` (`transaction_id`);--> statement-breakpoint
CREATE INDEX `idx_transaction_splits_sub_category_id` ON `transaction_splits` (`sub_category_id`);--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`kind` text NOT NULL,
	`date` text NOT NULL,
	`occurred_at` text NOT NULL,
	`total_amount_paisa` integer NOT NULL,
	`wallet_id` text NOT NULL,
	`target_wallet_id` text,
	`linked_parent_transaction_id` text,
	`sub_category_id` text,
	`is_split` integer DEFAULT false NOT NULL,
	`necessity` text DEFAULT 'essential' NOT NULL,
	`tags` text NOT NULL,
	`note` text,
	`tuition_student_id` text,
	`recurring_rule_id` text,
	`recurring_cycle_key` text,
	`source_debt_entry_id` text,
	FOREIGN KEY (`wallet_id`) REFERENCES `wallets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`target_wallet_id`) REFERENCES `wallets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`linked_parent_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sub_category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tuition_student_id`) REFERENCES `tuition_students`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recurring_rule_id`) REFERENCES `recurring_rules`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_transactions_kind" CHECK("transactions"."kind" IN ('expense', 'income', 'transfer', 'balance_adjustment', 'debt_movement')),
	CONSTRAINT "chk_transactions_necessity" CHECK("transactions"."necessity" IN ('essential', 'want')),
	CONSTRAINT "chk_transactions_recurring_pair" CHECK(("transactions"."recurring_rule_id" IS NULL) = ("transactions"."recurring_cycle_key" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `idx_transactions_sync_seq_id` ON `transactions` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_transactions_deleted_at` ON `transactions` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_transactions_date_deleted_at` ON `transactions` (`date`,`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_transactions_wallet_deleted_at` ON `transactions` (`wallet_id`,`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_transactions_sub_category_deleted_at` ON `transactions` (`sub_category_id`,`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_transactions_tuition_deleted_at` ON `transactions` (`tuition_student_id`,`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_transactions_linked_parent` ON `transactions` (`linked_parent_transaction_id`);--> statement-breakpoint
CREATE INDEX `idx_transactions_source_debt_entry` ON `transactions` (`source_debt_entry_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_transactions_recurring_rule_cycle` ON `transactions` (`recurring_rule_id`,`recurring_cycle_key`) WHERE "transactions"."recurring_rule_id" IS NOT NULL AND "transactions"."recurring_cycle_key" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `tuition_students` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`name` text NOT NULL,
	`monthly_fee_paisa` integer NOT NULL,
	`expected_salary_day` integer NOT NULL,
	`default_wallet_id` text,
	`is_archived` integer DEFAULT false NOT NULL,
	`archived_from_month` text,
	`note` text,
	FOREIGN KEY (`default_wallet_id`) REFERENCES `wallets`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "chk_tuition_students_salary_day" CHECK("tuition_students"."expected_salary_day" >= 1 AND "tuition_students"."expected_salary_day" <= 31),
	CONSTRAINT "chk_tuition_students_fee_positive" CHECK("tuition_students"."monthly_fee_paisa" > 0)
);
--> statement-breakpoint
CREATE INDEX `idx_tuition_students_sync_seq_id` ON `tuition_students` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_tuition_students_deleted_at` ON `tuition_students` (`deleted_at`);--> statement-breakpoint
CREATE TABLE `wallets` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`device_id` text NOT NULL,
	`sync_seq` integer DEFAULT 0 NOT NULL,
	`name` text NOT NULL,
	`icon` text NOT NULL,
	`color` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`is_on_budget` integer NOT NULL,
	`container_type` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`opening_balance_paisa` integer DEFAULT 0 NOT NULL,
	`opening_effective_date` text NOT NULL,
	`is_archived` integer DEFAULT false NOT NULL,
	CONSTRAINT "chk_wallets_container_type" CHECK("wallets"."container_type" IN ('spending', 'savings', 'investment'))
);
--> statement-breakpoint
CREATE INDEX `idx_wallets_sync_seq_id` ON `wallets` (`sync_seq`,`id`);--> statement-breakpoint
CREATE INDEX `idx_wallets_deleted_at` ON `wallets` (`deleted_at`);