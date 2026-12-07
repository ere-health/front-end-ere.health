import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { generateBundles, newPrescription, draftInKbv13Shape, POPUP_VALUES } from "./kbv14/generateBundles.mjs";
import {
  MedicamentProfile,
  MedicationRequestPrescription,
  saveMedicationToBundle,
  updateMedicationLine,
  validateMedication,
  getMedicationDisplayText,
  getMedicationPzn,
} from "../app/src/components/popup/boundary/MedicamentProfile.js";
import {
  getDosageText,
  prepareBundleForSigning,
  upgradeBundleToKbv14,
  URL_DOSAGE_FLAG,
  URL_RENDERED_DOSAGE_INSTRUCTION,
  URL_GENERATED_DOSAGE_INSTRUCTIONS_META,
} from "../app/src/prescriptions/entity/Kbv14.js";

const TYPES = ["pzn", "freetext", "ingredient", "compounding"];
const resource = (bundle, type) => bundle.entry.find(row => row.resource.resourceType === type).resource;
const extension = (res, url) => res.extension?.find(row => row.url === url);
const fixture = (type) => JSON.parse(fs.readFileSync(new URL(`./fixtures/kbv-1.4/${type}.json`, import.meta.url), "utf8"));

// The fixtures are validated against the KBV 1.4 profiles by the backend test
// FrontendBundlesKbv14ValidationTest. This test makes sure they are what the frontend generates.
for (const type of [...TYPES, "migrated-draft"]) {
  test(`${type}: generated bundle equals the fixture validated by the backend`, () => {
    assert.deepEqual(generateBundles()[type], fixture(type),
      "generated bundle changed, run `npm run update-fixtures` and the backend test FrontendBundlesKbv14ValidationTest");
  });
}

for (const type of TYPES) {
  test(`${type}: all resources use the 1.4 / 1.3 profiles and have a versionId`, () => {
    const bundle = generateBundles()[type];
    for (const res of [bundle, ...bundle.entry.map(row => row.resource)]) {
      assert.equal(res.meta.versionId, "1", `${res.resourceType}.meta.versionId`);
      assert.match(res.meta.profile[0], /KBV_PR_(ERP_[A-Za-z_]+\|1\.4|FOR_[A-Za-z_]+\|1\.3)$/);
    }
  });

  test(`${type}: popup values survive saving and reopening the popup`, () => {
    const bundle = saveMedicationToBundle(newPrescription("160.100.000.000.037.28"), POPUP_VALUES[type]);
    const medicationEntry = bundle.entry.find(row => row.resource.resourceType === "Medication");
    const medicationRequestEntry = bundle.entry.find(row => row.resource.resourceType === "MedicationRequest");
    const reopened = {
      ...MedicamentProfile.getValuesFromFHIR(medicationEntry),
      ...MedicationRequestPrescription.getValuesFromFHIR(medicationRequestEntry),
    };
    const expected = structuredClone(POPUP_VALUES[type]);
    if (expected.ingredients) {
      // removed ingredient lines are not saved
      expected.ingredients = expected.ingredients.filter(row => row !== null);
    }
    for (const [key, value] of Object.entries(expected)) {
      if (key === "ingredients") {
        value.forEach((ingredient, index) => {
          for (const [field, fieldValue] of Object.entries(ingredient)) {
            // numbers are entered as text and stored as numbers
            assert.equal(String(reopened.ingredients[index][field] ?? ""), String(fieldValue ?? ""), `ingredients[${index}].${field}`);
          }
        });
      } else {
        assert.equal(String(reopened[key] ?? ""), String(value ?? ""), key);
      }
    }
    assert.deepEqual(validateMedication(reopened), []);
  });

  test(`${type}: popup values are accepted by the popup validation`, () => {
    assert.deepEqual(validateMedication(POPUP_VALUES[type]), []);
  });
}

test("dosage: free text has flag, rendered text and generator meta data on the MedicationRequest", () => {
  const request = resource(generateBundles().pzn, "MedicationRequest");
  assert.equal(extension(request, URL_DOSAGE_FLAG).valueBoolean, true);
  assert.equal(extension(request, URL_RENDERED_DOSAGE_INSTRUCTION).valueMarkdown, "1-0-0-0");
  assert.ok(extension(request, URL_GENERATED_DOSAGE_INSTRUCTIONS_META));
  assert.deepEqual(request.dosageInstruction, [{ text: "1-0-0-0" }]);
});

test("dosage: without dosage the flag is false and there is no dosageInstruction", () => {
  const request = resource(generateBundles().freetext, "MedicationRequest");
  assert.equal(extension(request, URL_DOSAGE_FLAG).valueBoolean, false);
  assert.equal(extension(request, URL_RENDERED_DOSAGE_INSTRUCTION), undefined);
  assert.equal(extension(request, URL_GENERATED_DOSAGE_INSTRUCTIONS_META), undefined);
  assert.equal(request.dosageInstruction, undefined);
});

test("dosage: saving the popup with unchanged dosage keeps a structured dosage", () => {
  const bundle = newPrescription("160.100.000.000.037.28");
  const request = resource(bundle, "MedicationRequest");
  request.extension = request.extension.filter(row => row.url !== URL_DOSAGE_FLAG);
  request.extension.push({ url: URL_DOSAGE_FLAG, valueBoolean: true },
    { url: URL_RENDERED_DOSAGE_INSTRUCTION, valueMarkdown: "für 10 Tage: 1-0-1-0 Stück" });
  const structured = [{ timing: { repeat: { frequency: 2, period: 1, periodUnit: "d" } }, doseAndRate: [{ doseQuantity: { value: 1 } }] }];
  request.dosageInstruction = structuredClone(structured);

  saveMedicationToBundle(bundle, { ...POPUP_VALUES.pzn, dosageInstruction: getDosageText(request) });
  assert.deepEqual(resource(bundle, "MedicationRequest").dosageInstruction, structured);

  saveMedicationToBundle(bundle, { ...POPUP_VALUES.pzn, dosageInstruction: "1-1-1-1" });
  assert.deepEqual(resource(bundle, "MedicationRequest").dosageInstruction, [{ text: "1-1-1-1" }]);
});

test("pzn: unknown ingredient, package quantity with unit only", () => {
  const bundle = generateBundles().pzn;
  const medication = resource(bundle, "Medication");
  assert.equal(medication.ingredient.length, 1);
  assert.equal(medication.ingredient[0].itemCodeableConcept.extension[0].valueCode, "unknown");
  assert.deepEqual(resource(bundle, "MedicationRequest").dispenseRequest.quantity, { value: 1, unit: "Packung" });
});

test("ingredient: strength refers to a unit, no substitution", () => {
  const bundle = generateBundles().ingredient;
  assert.deepEqual(resource(bundle, "Medication").ingredient[0].strength, {
    numerator: { value: 20, unit: "mg" },
    denominator: { value: 1, unit: "Stück" },
  });
  assert.equal(resource(bundle, "MedicationRequest").substitution, undefined);
});

test("compounding: strength as quantity without unit of the denominator or as free text", () => {
  const medication = resource(generateBundles().compounding, "Medication");
  assert.equal(medication.ingredient.length, 3, "removed ingredient line is not saved");
  assert.deepEqual(medication.ingredient[0].strength, { numerator: { value: 20, unit: "g" }, denominator: { value: 1 } });
  assert.equal(medication.ingredient[2].strength.extension[0].valueString, "Ad 100 g");
  assert.equal(medication.extension[0].valueCodeableConcept.coding[0].code, "1208954007");
});

test("drafts in the 1.3 shape are migrated before signing", () => {
  const bundle = draftInKbv13Shape();
  assert.equal(bundle.meta.profile[0], "https://fhir.kbv.de/StructureDefinition/KBV_PR_ERP_Bundle|1.3");

  const migrated = prepareBundleForSigning(structuredClone(bundle));

  assert.equal(migrated.meta.profile[0], "https://fhir.kbv.de/StructureDefinition/KBV_PR_ERP_Bundle|1.4");
  assert.equal(resource(migrated, "Patient").meta.profile[0], "https://fhir.kbv.de/StructureDefinition/KBV_PR_FOR_Patient|1.3");
  assert.equal(resource(migrated, "Patient").identifier[0].type.coding[0].code, "KVZ10");
  const migratedRequest = resource(migrated, "MedicationRequest");
  assert.deepEqual(migratedRequest.dosageInstruction, [{ text: "1-0-1" }]);
  assert.equal(extension(migratedRequest, URL_DOSAGE_FLAG).valueBoolean, true);
  assert.equal(extension(migratedRequest, URL_RENDERED_DOSAGE_INSTRUCTION).valueMarkdown, "1-0-1");
  assert.deepEqual(migratedRequest.dispenseRequest.quantity, { value: 2, unit: "Packung" });
  assert.equal(resource(migrated, "Medication").ingredient.length, 1);
});

test("a prescription dated before 2026-07-01 stays in its 1.3 shape", () => {
  const bundle = newPrescription("160.100.000.000.037.28");
  bundle.meta.profile = ["https://fhir.kbv.de/StructureDefinition/KBV_PR_ERP_Bundle|1.3"];
  resource(bundle, "MedicationRequest").authoredOn = "2026-06-30";
  const before = structuredClone(bundle);
  assert.deepEqual(upgradeBundleToKbv14(bundle), before);
});

test("medication line: display text and PZN per medication type", () => {
  const bundles = generateBundles();
  assert.equal(getMedicationDisplayText(resource(bundles.pzn, "Medication")), "Januvia® 50 mg 28 Filmtabletten N1");
  assert.equal(getMedicationDisplayText(resource(bundles.freetext, "Medication")), "Metformin 850mg Tabletten N3");
  assert.equal(getMedicationDisplayText(resource(bundles.ingredient, "Medication")), "Simvastatin 20 mg");
  assert.equal(getMedicationDisplayText(resource(bundles.compounding, "Medication")),
    "Viskose Aluminiumchlorid-Hexahydrat-Lösung 20 % (NRF 11.132.)");
  assert.equal(getMedicationPzn(resource(bundles.pzn, "Medication")), "00814665");
  for (const type of ["freetext", "ingredient", "compounding"]) {
    assert.equal(getMedicationPzn(resource(bundles[type], "Medication")), "", type);
  }
});

test("medication line: editing name, PZN and dosage only changes what the medication type has", () => {
  const bundles = generateBundles();

  updateMedicationLine(bundles.pzn, "medicationText", "Januvia 100 mg");
  updateMedicationLine(bundles.pzn, "pznCode", "00814671");
  updateMedicationLine(bundles.pzn, "dosageInstruction", "0-0-1");
  assert.equal(resource(bundles.pzn, "Medication").code.text, "Januvia 100 mg");
  assert.equal(resource(bundles.pzn, "Medication").code.coding[0].code, "00814671");
  assert.equal(getDosageText(resource(bundles.pzn, "MedicationRequest")), "0-0-1");
  assert.equal(resource(bundles.pzn, "Medication").dosageInstruction, undefined, "the dosage belongs to the MedicationRequest");

  const ingredientBefore = structuredClone(resource(bundles.ingredient, "Medication"));
  updateMedicationLine(bundles.ingredient, "medicationText", "Simvastatin");
  updateMedicationLine(bundles.ingredient, "pznCode", "00814671");
  assert.deepEqual(resource(bundles.ingredient, "Medication"), ingredientBefore);

  updateMedicationLine(bundles.freetext, "pznCode", "00814671");
  assert.equal(resource(bundles.freetext, "Medication").code.coding[0].code, "freitext");

  updateMedicationLine(bundles.freetext, "dosageInstruction", "");
  assert.equal(extension(resource(bundles.freetext, "MedicationRequest"), URL_DOSAGE_FLAG).valueBoolean, false);
});

test("popup validation: rules of the medication types", () => {
  const messages = (type, changes) => validateMedication({ ...structuredClone(POPUP_VALUES[type]), ...changes }).join("\n");

  assert.match(messages("pzn", { pznCode: "814665" }), /PZN muss aus genau 8 Ziffern/);
  assert.match(messages("pzn", { normgroesseCode: "KA" }), /Normgröße \(N1, N2 oder N3\) oder eine Packungsgröße/);
  assert.equal(messages("pzn", { normgroesseCode: "KA", amountNumeratorValue: "28", amountNumeratorUnit: "Stück" }), "");
  assert.match(messages("pzn", { dispenseQuantity: 0 }), /Anzahl der Packungen/);
  assert.match(messages("freetext", { medicationText: " " }), /Verordnungstext muss angegeben werden/);
  assert.match(messages("ingredient", { dformText: "" }), /Darreichungsform muss angegeben werden/);
  assert.match(messages("ingredient", { ingredients: [{ askText: "Simvastatin", strengthNumeratorValue: "", strengthNumeratorUnit: "mg" }] }),
    /Wirkstärke muss mit Zahlenwert und Maßeinheit/);
  assert.match(messages("compounding", { amountNumeratorValue: "" }), /Gesamtmenge der Rezeptur/);
  assert.match(messages("compounding", { ingredients: [null] }), /mindestens einen Bestandteil/);
  assert.match(messages("compounding", { ingredients: [{ pznText: "Wasser", strengthText: "", strengthNumeratorValue: "" }] }),
    /Menge muss als Freitext oder mit Zahlenwert/);
  assert.match(messages("compounding", { medicationText: "x".repeat(71) }), /höchstens 70 Zeichen/);
});

test("changing the medication type in the popup starts with values that only miss user input", () => {
  for (const { value: profile } of MedicamentProfile.profiles) {
    const empty = { profile, uuid: "x", ...MedicamentProfile.buildEmpty(profile), ...MedicationRequestPrescription.buildEmpty() };
    assert.doesNotThrow(() => validateMedication(empty), profile);
    assert.ok(validateMedication(empty).length > 0, `${profile}: an empty medication can not be saved`);
  }
});

test("KBV TA P36-39: the date of issue is set to the date of the signature in German time", async () => {
  const { setIssueDateToToday } = await import("../app/src/prescriptions/entity/Kbv14.js");
  const bundle = { entry: [{ resource: { resourceType: "MedicationRequest", authoredOn: "2026-11-30" } }] };
  // 23:30 UTC is already the next day in Germany
  setIssueDateToToday(bundle, new Date("2026-12-06T23:30:00Z"));
  assert.equal(bundle.entry[0].resource.authoredOn, "2026-12-07");
});

test("KBV TA P36-26: a compounding prescription needs a dosage", () => {
  const errors = validateMedication({ ...POPUP_VALUES.compounding, dosageInstruction: " " });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Gebrauchsanweisung/);
});

test("KBV TA Tabelle 42: dosage and amount are limited in length", () => {
  assert.equal(validateMedication({ ...POPUP_VALUES.pzn, dosageInstruction: "x".repeat(501) }).length, 1);
  assert.equal(validateMedication({ ...POPUP_VALUES.ingredient, amountNumeratorValue: "12345678" }).length, 1);
});

// ---- KBV TA e16A P6-02, P36-38, Tabelle 42 ID 7, 9, 73-75, 77: accident, payor and co-payment ----
const URL_ACCIDENT = "https://fhir.kbv.de/StructureDefinition/KBV_EX_FOR_Accident";
const kbv14 = await import("../app/src/prescriptions/entity/Kbv14.js");

function accidentBundle({ code, day, company, payorType = "GKV", alternativeIk, authoredOn = "2026-12-07" } = {}) {
  const bundle = structuredClone(generateBundles().pzn);
  const request = resource(bundle, "MedicationRequest");
  request.authoredOn = authoredOn;
  if (code) {
    const extension = [{ url: "Unfallkennzeichen", valueCoding: { system: "https://fhir.kbv.de/CodeSystem/KBV_CS_FOR_Ursache_Type", code } }];
    if (day !== undefined) extension.push({ url: "Unfalltag", valueDate: day });
    if (company !== undefined) extension.push({ url: "Unfallbetrieb", valueString: company });
    request.extension.push({ url: URL_ACCIDENT, extension });
  }
  resource(bundle, "Coverage").type.coding[0].code = payorType;
  if (alternativeIk !== undefined) kbv14.setAlternativeIk(bundle, alternativeIk);
  return bundle;
}
const coPayment = (bundle) => resource(bundle, "MedicationRequest").extension.find(row => row.url.includes("StatusCoPayment")).valueCoding.code;
const accidentParts = (bundle) => resource(bundle, "MedicationRequest").extension.find(row => row.url === URL_ACCIDENT).extension.map(row => row.url);

test("accident at work: free of co-payment, payor type UK uses the KBV code system", () => {
  const bundle = kbv14.applyAccidentRules(accidentBundle({ code: "2", day: "2026-12-01", company: "Werk", payorType: "UK", alternativeIk: "120591802" }));
  assert.equal(coPayment(bundle), "1");
  assert.equal(resource(bundle, "Coverage").type.coding[0].system, "https://fhir.kbv.de/CodeSystem/KBV_CS_FOR_Payor_Type_KBV");
  assert.deepEqual(kbv14.validateAccident(bundle), []);
  assert.equal(kbv14.getAccidentData(prepareBundleForSigning(bundle)).alternativeIk, "120591802");
});

test("ordinary accident: co-payment stays, payor type GKV keeps the German code system", () => {
  const bundle = kbv14.applyAccidentRules(accidentBundle({ code: "1", day: "2026-12-01" }));
  assert.equal(coPayment(bundle), "0");
  assert.equal(resource(bundle, "Coverage").type.coding[0].system, "http://fhir.de/CodeSystem/versicherungsart-de-basis");
  assert.deepEqual(kbv14.validateAccident(bundle), []);
});

test("SER and payor type BG are free of co-payment", () => {
  const ser = accidentBundle();
  resource(ser, "MedicationRequest").extension.find(row => row.url.endsWith("KBV_EX_FOR_SER")).valueBoolean = true;
  assert.equal(coPayment(kbv14.applyAccidentRules(ser)), "1");
  assert.equal(coPayment(kbv14.applyAccidentRules(accidentBundle({ payorType: "BG" }))), "1");
});

test("only the accident elements allowed for the Unfallkennzeichen are transmitted", () => {
  const disease = accidentBundle({ code: "4", day: "2026-12-01", company: "Werk", payorType: "BG", alternativeIk: "120591802" });
  assert.deepEqual(accidentParts(kbv14.applyAccidentRules(disease)), ["Unfallkennzeichen"]);
  const accident = accidentBundle({ code: "1", day: "2026-12-01", company: "Werk" });
  assert.deepEqual(accidentParts(kbv14.applyAccidentRules(accident)), ["Unfallkennzeichen", "Unfalltag"]);
  // the alternative IK is kept while editing and removed before signing if it must not be transmitted
  const gkv = accidentBundle({ code: "1", day: "2026-12-01", alternativeIk: "120591802" });
  assert.equal(kbv14.getAccidentData(kbv14.applyAccidentRules(gkv)).alternativeIk, "120591802");
  assert.equal(kbv14.getAccidentData(prepareBundleForSigning(gkv)).alternativeIk, undefined);
  assert.equal(resource(gkv, "Coverage").payor[0].identifier.extension, undefined);
});

test("accident validation", () => {
  const fields = (options) => kbv14.validateAccident(accidentBundle(options)).map(error => error.field);
  assert.deepEqual(fields({ code: "2", day: "2026-12-01", company: "Werk" }), ["coverage-payor-type"]);
  assert.deepEqual(fields({ payorType: "BG" }), ["coverage-payor-type"]);
  assert.deepEqual(fields({ code: "4", payorType: "BG" }), ["coverage-alternative-iknr"]);
  assert.deepEqual(fields({ code: "4", payorType: "BG", alternativeIk: "12345" }), ["coverage-alternative-iknr"]);
  assert.deepEqual(fields({ code: "1", day: "" }), ["Unfalltag"]);
  assert.deepEqual(fields({ code: "1", day: "2026-12-08" }), ["Unfalltag"]);
  assert.deepEqual(fields({ code: "1", day: "2026-12-7" }), []);
  assert.deepEqual(fields({ code: "2", day: "2026-12-01", company: " ", payorType: "UK", alternativeIk: "120591802" }), ["unfallbetrieb"]);
  assert.deepEqual(fields({}), []);
});
