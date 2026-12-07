// Builds one prescription bundle per medication type exactly the way the app does:
// new prescription template -> medication popup "Speichern" -> preparation for signing.
// The result is validated against the KBV 1.4 profiles by the backend test
// FrontendBundlesKbv14ValidationTest (gematik reference validator).
import { NewPrescriptionTemplate } from "../../template/NewPrescriptionTemplate.js";
import { saveMedicationToBundle } from "../../app/src/components/popup/boundary/MedicamentProfile.js";
import { prepareBundleForSigning } from "../../app/src/prescriptions/entity/Kbv14.js";

export const AUTHORED_ON = "2026-12-07";
const TIMESTAMP = AUTHORED_ON + "T08:30:00.000Z";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// the popup keeps the id of the medication it edits
export const MEDICATION_ID = id(8);

/** A new prescription as the app creates it, with patient, doctor and insurance filled in. */
export function newPrescription(prescriptionId) {
  const bundle = JSON.parse(NewPrescriptionTemplate
    .replaceAll("$LAST_UPDATED", TIMESTAMP)
    .replaceAll("$TIMESTAMP", TIMESTAMP)
    .replaceAll("$COMPOSITION_DATE", TIMESTAMP)
    .replaceAll("$BUNDLE_ID", id(1))
    .replaceAll("$PRESCRIPTION_ID", prescriptionId)
    .replaceAll("$PATIENT_ID", id(2))
    .replaceAll("$PRACTITIONER_ID", id(3))
    .replaceAll("$ORGANIZATION_ID", id(4))
    .replaceAll("$MEDICATION_REQUEST_ID", id(5))
    .replaceAll("$COVERAGE_ID", id(6))
    .replaceAll("$COMPOSITION_ID", id(7))
    .replaceAll("$MEDICATION_ID", id(8)));
  const resource = (type) => bundle.entry.find(row => row.resource.resourceType === type).resource;
  const address = (target, street, number, postalCode, city) => {
    target.line = [`${street} ${number}`];
    target._line[0].extension[0].valueString = number;
    target._line[0].extension[1].valueString = street;
    target.postalCode = postalCode;
    target.city = city;
  };

  resource("Composition").author[1].identifier.value = "Y/400/2107/36/999";
  resource("MedicationRequest").authoredOn = AUTHORED_ON;

  const patient = resource("Patient");
  patient.identifier[0].value = "X234567890";
  patient.name[0].family = "Königsstein";
  patient.name[0]._family.extension[0].valueString = "Königsstein";
  patient.name[0].given[0] = "Ludger";
  patient.birthDate = "1935-06-22";
  address(patient.address[0], "Musterstr.", "1", "10623", "Berlin");

  const practitioner = resource("Practitioner");
  practitioner.identifier[0].value = "838382202";
  practitioner.name[0].family = "Topp-Glücklich";
  practitioner.name[0]._family.extension[0].valueString = "Topp-Glücklich";
  practitioner.name[0].given[0] = "Hans";

  const organization = resource("Organization");
  organization.name = "Hausarztpraxis Dr. Topp-Glücklich";
  organization.identifier[0].value = "031234567";
  organization.telecom[0].value = "0301234567";
  address(organization.address[0], "Musterstr.", "2", "10623", "Berlin");

  const coverage = resource("Coverage");
  coverage.payor[0].identifier.value = "104212059";
  coverage.payor[0].display = "AOK Rheinland/Hamburg";
  return bundle;
}

/** The values the medication popup holds for each of the four medication types. */
export const POPUP_VALUES = {
  pzn: {
    profile: "PZN", uuid: MEDICATION_ID,
    pznText: "Januvia® 50 mg 28 Filmtabletten N1", pznCode: "00814665",
    normgroesseCode: "N1", dformCode: "FTA", medCatCode: "00", isVaccine: false,
    amountNumeratorValue: "", amountNumeratorUnit: "", amountNumUnitCode: "", amountDenominatorValue: 1,
    dispenseQuantity: 1, dosageInstruction: "1-0-0-0",
  },
  freetext: {
    profile: "FreeText", uuid: MEDICATION_ID,
    medicationText: "Metformin 850mg Tabletten N3", medCatCode: "00", isVaccine: false,
    dispenseQuantity: 1, dosageInstruction: "",
  },
  ingredient: {
    profile: "Ingredient", uuid: MEDICATION_ID,
    normgroesseCode: "N3", dformText: "Tabletten", medCatCode: "00", isVaccine: false,
    amountNumeratorValue: "100", amountNumeratorUnit: "Stück", amountNumUnitCode: "", amountDenominatorValue: 1,
    ingredients: [
      { askCode: "23816", askText: "Simvastatin", strengthText: "",
        strengthNumeratorValue: "20", strengthNumeratorUnit: "mg", strengthNumUnitCode: "", strengthDenominatorValue: 1 },
    ],
    dispenseQuantity: 1, dosageInstruction: "0-0-1-0",
  },
  compounding: {
    profile: "Compounding", uuid: MEDICATION_ID,
    medicationText: "Viskose Aluminiumchlorid-Hexahydrat-Lösung 20 % (NRF 11.132.)",
    packagingText: "Deo-Roller", dformText: "Gel", medCatCode: "00", isVaccine: false,
    amountNumeratorValue: "100", amountNumeratorUnit: "ml", amountNumUnitCode: "", amountDenominatorValue: 1,
    ingredients: [
      { pznCode: "10206346", pznText: "Aluminiumchlorid-Hexahydrat", dformText: "", strengthText: "",
        strengthNumeratorValue: "20", strengthNumeratorUnit: "g", strengthNumUnitCode: "", strengthDenominatorValue: 1 },
      // a removed ingredient line stays in the popup state as null
      null,
      { pznCode: "", pznText: "Hydroxyethylcellulose 250", dformText: "Pulver", strengthText: "",
        strengthNumeratorValue: "2", strengthNumeratorUnit: "g", strengthNumUnitCode: "", strengthDenominatorValue: 1 },
      { pznCode: "", pznText: "Gereinigtes Wasser", dformText: "", strengthText: "Ad 100 g",
        strengthNumeratorValue: "", strengthNumeratorUnit: "", strengthNumUnitCode: "", strengthDenominatorValue: 1 },
    ],
    dispenseQuantity: 1, dosageInstruction: "Jeden 2. Tag vorm Schlafen dünn auf Achselhöhle auftragen",
  },
};

const PRESCRIPTION_IDS = {
  pzn: "160.100.000.000.037.28",
  freetext: "160.100.000.000.038.25",
  ingredient: "160.100.000.000.039.22",
  compounding: "160.100.000.000.040.19",
};

/**
 * A PZN prescription the way the app stored it as a draft before the 1.4 update: 1.3 / 1.2
 * profiles without versionId, dosage flag inside dosageInstruction, packages as UCUM code,
 * patient identifier of type GKV, no ingredient.
 */
export function draftInKbv13Shape() {
  const bundle = saveMedicationToBundle(newPrescription("160.100.000.000.041.16"), POPUP_VALUES.pzn);
  const resource = (type) => bundle.entry.find(row => row.resource.resourceType === type).resource;
  for (const res of [bundle, ...bundle.entry.map(row => row.resource)]) {
    delete res.meta.versionId;
    res.meta.profile = res.meta.profile.map(profile => profile
      .replace("|1.4", "|1.3")
      .replace(/(KBV_PR_FOR_\w+)\|1\.3/, "$1|1.2"));
  }
  const request = resource("MedicationRequest");
  request.extension = request.extension.filter(row => !DOSAGE_URLS.includes(row.url));
  request.dosageInstruction = [{
    extension: [{ url: "https://fhir.kbv.de/StructureDefinition/KBV_EX_ERP_DosageFlag", valueBoolean: true }],
    text: "1-0-1",
  }];
  request.dispenseRequest.quantity = { value: 2, system: "http://unitsofmeasure.org", code: "{Package}" };
  resource("Patient").identifier[0].type.coding[0].code = "GKV";
  delete resource("Medication").ingredient;
  return bundle;
}

const DOSAGE_URLS = [
  "https://fhir.kbv.de/StructureDefinition/KBV_EX_ERP_DosageFlag",
  "http://hl7.org/fhir/5.0/StructureDefinition/extension-MedicationRequest.renderedDosageInstruction",
  "http://ig.fhir.de/igs/medication/StructureDefinition/GeneratedDosageInstructionsMeta",
];

/** @returns {Object<string, object>} bundle ready to be signed, by medication type */
export function generateBundles() {
  const bundles = {};
  for (const [type, popupValues] of Object.entries(POPUP_VALUES)) {
    const bundle = saveMedicationToBundle(newPrescription(PRESCRIPTION_IDS[type]), popupValues);
    bundles[type] = prepareBundleForSigning(structuredClone(bundle));
  }
  bundles["migrated-draft"] = prepareBundleForSigning(draftInKbv13Shape());
  return bundles;
}
