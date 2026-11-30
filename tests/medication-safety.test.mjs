import test from "node:test";
import assert from "node:assert/strict";
import { normalizeMedicationItem, buildSafetyPayload } from "../frontend/src/services/medicationSafetyPayload.js";

test("selector entries, flat records and plain text become backend medication items", () => {
    assert.deepEqual(normalizeMedicationItem({ medicine: { id: 7, name: " Lisinopril ", unit: "mg" }, dosage: 20, frequency: 1 }),
        { id: 7, name: "Lisinopril", dosage: 20, unit: "mg", frequency: 1 });
    assert.deepEqual(normalizeMedicationItem({ name: "Warfarin", dosage: "5", unit: "mg" }), { name: "Warfarin", dosage: 5, unit: "mg" });
    assert.deepEqual(normalizeMedicationItem("  Aspirin "), { name: "Aspirin" });
});

test("unusable entries and invalid numbers are dropped instead of sent", () => {
    for (const entry of [null, undefined, "", "   ", 5, {}, { medicine: null }, { medicine: { id: 0 } }, { id: -1 }]) {
        assert.equal(normalizeMedicationItem(entry), null);
    }
    assert.deepEqual(normalizeMedicationItem({ name: "X", dosage: "abc", frequency: -2 }), { name: "X" });
    assert.deepEqual(normalizeMedicationItem({ name: "X", dosage: "", frequency: null }), { name: "X" });
    assert.deepEqual(normalizeMedicationItem({ name: "X", dosage: 0 }), { name: "X", dosage: 0 });
    assert.equal(normalizeMedicationItem({ name: "y".repeat(400) }).name.length, 150);
});

test("payload has no patient identifier, removes blank and repeated allergies, and keeps the candidate", () => {
    const payload = buildSafetyPayload({
        medications: [{ medicine: { id: 1, name: "Lisinopril" }, dosage: 10, frequency: 1 }, null],
        candidate: { medicine: { id: 2, name: "Spironolactone" } },
        allergies: ["Penicillin", " penicillin ", "", { name: "Sulfa" }, null, "Penicillin"],
    });
    assert.deepEqual(payload, {
        medications: [{ id: 1, name: "Lisinopril", dosage: 10, frequency: 1 }],
        allergies: ["Penicillin", "penicillin", "Sulfa"],
        include_fda_details: false,
        candidate: { id: 2, name: "Spironolactone" },
    });
    assert.ok(!("patient_id" in payload));
});

test("nothing to check returns null, and lists stay within the backend's limit of 50", () => {
    assert.equal(buildSafetyPayload({ medications: [null, ""], allergies: ["Penicillin"] }), null);
    assert.equal(buildSafetyPayload(), null);
    const many = buildSafetyPayload({ medications: Array.from({ length: 60 }, (_, i) => `Med ${i}`), allergies: Array.from({ length: 60 }, (_, i) => `A${i}`) });
    assert.equal(many.medications.length, 50);
    assert.equal(many.allergies.length, 50);
    assert.ok(!("candidate" in many));
});
