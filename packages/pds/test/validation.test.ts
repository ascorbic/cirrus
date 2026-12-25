import { describe, it, expect } from "vitest";
import * as AtprotoLexicons from "@atcute/atproto";
import * as BlueskyLexicons from "@atcute/bluesky";
import {
	InvalidRecordError,
	RecordValidator,
	validator,
} from "../src/validation";

type BundledRecordSchema = {
	type: "record";
	object: { shape: { $type: { expected: string } } };
};

/** NSIDs of every record schema the @atcute lexicon packages ship. */
const bundledRecordTypes = [AtprotoLexicons, BlueskyLexicons]
	.flatMap((lexicons) => Object.values(lexicons))
	.map((lexicon) => (lexicon as { mainSchema?: unknown }).mainSchema)
	.filter(
		(schema): schema is BundledRecordSchema =>
			(schema as { type?: unknown } | undefined)?.type === "record",
	)
	.map((schema) => schema.object.shape.$type.expected);

const post = (overrides: Record<string, unknown> = {}) => ({
	$type: "app.bsky.feed.post",
	text: "Hello world",
	createdAt: new Date().toISOString(),
	...overrides,
});

describe("RecordValidator", () => {
	describe("default (optimistic) mode", () => {
		const v = new RecordValidator();

		it("accepts records for unknown collections with status 'unknown'", () => {
			const result = v.validate({
				collection: "com.example.unknown",
				record: { text: "test" },
			});
			expect(result.status).toBe("unknown");
		});

		it("validates known collections and reports 'valid'", () => {
			const result = v.validate({
				collection: "app.bsky.feed.post",
				record: post(),
			});
			expect(result.status).toBe("valid");
		});

		it("throws InvalidRecordError when a known record is invalid", () => {
			expect(() => {
				v.validate({
					collection: "app.bsky.feed.post",
					record: { $type: "app.bsky.feed.post", text: "no createdAt" },
				});
			}).toThrow(InvalidRecordError);
		});
	});

	describe("validate flag", () => {
		const v = new RecordValidator();

		it("validate=true rejects unknown collections", () => {
			expect(() => {
				v.validate({
					collection: "com.example.unknown",
					record: { text: "test" },
					validate: true,
				});
			}).toThrow(/unknown lexicon type/i);
		});

		it("validate=false skips schema validation and round-trips the record", () => {
			const record = {
				$type: "app.bsky.feed.post",
				text: "no createdAt",
			};
			const result = v.validate({
				collection: "app.bsky.feed.post",
				record,
				validate: false,
			});
			expect(result.status).toBeUndefined();
			// Confirm a record that *would* fail schema validation passes through
			// when validate=false (the schema requires createdAt).
			expect(result.record).toMatchObject({
				$type: "app.bsky.feed.post",
				text: "no createdAt",
			});
			expect(result.record.createdAt).toBeUndefined();
		});

		it("validate=false still rejects legacy blob refs", () => {
			expect(() => {
				v.validate({
					collection: "app.bsky.feed.post",
					record: post({
						embed: { cid: "bafyreib2rxk3rybk3aobmv5cjuql3bm2twh4jo5uxgf5kkkqg5jkvqg5va", mimeType: "image/png" },
					}),
					validate: false,
				});
			}).toThrow(/legacy blobs/i);
		});

		it("validate=false still reconciles $type with collection", () => {
			const { record } = v.validate({
				collection: "app.bsky.feed.post",
				record: { text: "no type", createdAt: new Date().toISOString() },
				validate: false,
			});
			expect(record.$type).toBe("app.bsky.feed.post");
		});
	});

	describe("$type reconciliation", () => {
		const v = new RecordValidator();

		it("fills in missing $type from collection", () => {
			const result = v.validate({
				collection: "app.bsky.feed.post",
				record: { text: "Hi", createdAt: new Date().toISOString() },
			});
			expect(result.record.$type).toBe("app.bsky.feed.post");
			expect(result.status).toBe("valid");
		});

		it("rejects mismatched $type", () => {
			expect(() => {
				v.validate({
					collection: "app.bsky.feed.post",
					record: { $type: "app.bsky.feed.like", text: "Hi" },
				});
			}).toThrow(/expected app\.bsky\.feed\.post/);
		});
	});

	describe("rkey validation", () => {
		const v = new RecordValidator();

		it("rejects an invalid rkey for app.bsky.actor.profile (must be 'self')", () => {
			expect(() => {
				v.validate({
					collection: "app.bsky.actor.profile",
					record: { $type: "app.bsky.actor.profile" },
					rkey: "not-self",
				});
			}).toThrow(/invalid record key/i);
		});

		it("rejects empty-string rkey unconditionally (even with validate=false)", () => {
			expect(() => {
				v.validate({
					collection: "com.example.unknown",
					record: { foo: "bar" },
					rkey: "",
					validate: false,
				});
			}).toThrow(/invalid record key/i);
		});

		it("rejects rkey containing path-traversal chars unconditionally", () => {
			expect(() => {
				v.validate({
					collection: "com.example.unknown",
					record: { foo: "bar" },
					rkey: "../etc",
					validate: false,
				});
			}).toThrow(/invalid record key/i);
		});

		it("accepts the literal 'self' rkey for profile", () => {
			const result = v.validate({
				collection: "app.bsky.actor.profile",
				record: { $type: "app.bsky.actor.profile" },
				rkey: "self",
			});
			expect(result.status).toBe("valid");
		});
	});

	describe("legacy blob rejection", () => {
		const v = new RecordValidator();

		it("rejects records containing a legacy blob ref", () => {
			expect(() => {
				v.validate({
					collection: "com.example.unknown",
					record: {
						avatar: {
							cid: "bafyreib2rxk3rybk3aobmv5cjuql3bm2twh4jo5uxgf5kkkqg5jkvqg5va",
							mimeType: "image/png",
						},
					},
				});
			}).toThrow(/legacy blobs/i);
		});
	});

	describe("required fields", () => {
		const v = new RecordValidator();

		it("rejects records missing required fields", () => {
			expect(() => {
				v.validate({
					collection: "app.bsky.graph.follow",
					record: {
						$type: "app.bsky.graph.follow",
						createdAt: new Date().toISOString(),
					},
				});
			}).toThrow(InvalidRecordError);
		});
	});

	// Label records are meant for space repos. Without the schema a malformed
	// one was accepted unvalidated and a well-formed one written with
	// validate: true was refused as an unknown type.
	describe("com.atproto.label.record", () => {
		const v = new RecordValidator();
		const label = (overrides: Record<string, unknown> = {}) => ({
			$type: "com.atproto.label.record",
			uri: "at://did:plc:alice234567abcdefghijklm/app.bsky.feed.post/3jzfcijpj2z2a",
			val: "spam",
			cts: new Date().toISOString(),
			...overrides,
		});

		it("accepts a well-formed label with validate=true", () => {
			const result = v.validate({
				collection: "com.atproto.label.record",
				record: label(),
				rkey: "3jzfcijpj2z2a",
				validate: true,
			});
			expect(result.status).toBe("valid");
		});

		it("rejects a label missing its creation time", () => {
			expect(() => {
				v.validate({
					collection: "com.atproto.label.record",
					record: label({ cts: undefined }),
				});
			}).toThrow(InvalidRecordError);
		});

		it("rejects a label value longer than 128 characters", () => {
			expect(() => {
				v.validate({
					collection: "com.atproto.label.record",
					record: label({ val: "x".repeat(129) }),
				});
			}).toThrow(InvalidRecordError);
		});

		it("rejects a record key that is not a TID", () => {
			expect(() => {
				v.validate({
					collection: "com.atproto.label.record",
					record: label(),
					rkey: "self",
				});
			}).toThrow(/invalid record key/i);
		});
	});

	describe("schema set", () => {
		const v = new RecordValidator();

		it("includes app.bsky and com.atproto record schemas", () => {
			expect(v.hasSchema("app.bsky.feed.post")).toBe(true);
			expect(v.hasSchema("app.bsky.actor.profile")).toBe(true);
			expect(v.hasSchema("com.atproto.lexicon.schema")).toBe(true);
			expect(v.hasSchema("chat.bsky.actor.declaration")).toBe(true);
			expect(v.hasSchema("com.example.unknown")).toBe(false);
		});

		it("loads at least the expected number of record types", () => {
			expect(v.getLoadedSchemas().length).toBeGreaterThanOrEqual(18);
		});

		// The reference PDS validates every atproto and Bluesky record type. One
		// the lexicon packages ship but recordSchemas leaves out is stored
		// unvalidated, and refused under validate: true, as label records were.
		it("registers every record schema the lexicon packages ship", () => {
			expect(bundledRecordTypes).toContain("com.atproto.label.record");
			expect(v.getLoadedSchemas()).toEqual(
				expect.arrayContaining(bundledRecordTypes),
			);
		});
	});

	describe("record types added with the @atcute upgrade", () => {
		const v = new RecordValidator();
		const tid = "3jzfcijpj2z2a";
		const createdAt = new Date().toISOString();
		const cases = [
			{
				collection: "app.bsky.actor.link",
				rkey: tid,
				valid: { url: "https://example.com", title: "Example", createdAt },
				invalid: { url: "not a url", createdAt },
			},
			{
				collection: "app.bsky.actor.contentVisibilityDeclaration",
				rkey: "self",
				valid: { hideFromAlgorithmicRecommendations: true },
				invalid: {},
			},
			{
				collection: "app.bsky.graph.referencelistoptout",
				rkey: tid,
				valid: {
					subject: `at://did:plc:alice234567abcdefghijklm/app.bsky.graph.list/${tid}`,
					createdAt,
				},
				invalid: { subject: "https://example.com/list", createdAt },
			},
			{
				collection: "com.atproto.space.policy",
				rkey: "self",
				valid: {
					policy: {
						$type: "com.atproto.memberspace.policy",
						publicRead: false,
						publicWrite: false,
						publishPolicy: true,
						publishMembers: false,
					},
				},
				invalid: {
					policy: {
						$type: "com.atproto.memberspace.policy",
						publicRead: "yes",
					},
				},
			},
			{
				collection: "com.atproto.memberspace.member",
				rkey: "did:plc:alice234567abcdefghijklm",
				valid: { read: true, write: false },
				invalid: { read: true },
			},
		];

		it.each(cases)(
			"accepts a well-formed $collection with validate=true",
			({ collection, rkey, valid }) => {
				const result = v.validate({
					collection,
					record: valid,
					rkey,
					validate: true,
				});
				expect(result.status).toBe("valid");
			},
		);

		it.each(cases)(
			"rejects a malformed $collection",
			({ collection, rkey, invalid }) => {
				expect(() => {
					v.validate({ collection, record: invalid, rkey });
				}).toThrow(InvalidRecordError);
			},
		);
	});

	describe("shared validator instance", () => {
		it("exports a default validator", () => {
			expect(validator).toBeInstanceOf(RecordValidator);
			expect(validator.hasSchema("app.bsky.feed.post")).toBe(true);
		});
	});
});
