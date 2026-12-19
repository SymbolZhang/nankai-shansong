CREATE TABLE `orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slot` text NOT NULL,
	`src` integer NOT NULL,
	`dst` integer NOT NULL,
	`created` integer NOT NULL,
	`expires` integer NOT NULL,
	`deadline` integer NOT NULL,
	`cents` integer NOT NULL,
	`distance` real NOT NULL,
	`creator` text,
	`rider` text,
	`accepted` integer,
	`pickup` integer,
	`finish` integer,
	`claim` text,
	FOREIGN KEY (`rider`) REFERENCES `riders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_slot_unique` ON `orders` (`slot`);--> statement-breakpoint
CREATE INDEX `orders_open` ON `orders` (`rider`,`expires`);--> statement-breakpoint
CREATE INDEX `orders_personal` ON `orders` (`rider`,`finish`);--> statement-breakpoint
CREATE INDEX `orders_board` ON `orders` (`finish`);--> statement-breakpoint
CREATE INDEX `orders_creator` ON `orders` (`creator`,`created`);--> statement-breakpoint
CREATE UNIQUE INDEX `orders_claim` ON `orders` (`claim`);--> statement-breakpoint
CREATE TABLE `riders` (
	`id` text PRIMARY KEY NOT NULL,
	`key_hash` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`joined` integer NOT NULL,
	`seen` integer NOT NULL,
	`photo` text NOT NULL,
	`share_log` integer DEFAULT 0 NOT NULL,
	`accepting` integer DEFAULT 1 NOT NULL,
	`motion` text NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `riders_key_hash_unique` ON `riders` (`key_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `riders_name_key_unique` ON `riders` (`name_key`);--> statement-breakpoint
CREATE INDEX `rider_presence` ON `riders` (`seen`);--> statement-breakpoint
CREATE INDEX `rider_joined` ON `riders` (`joined`);