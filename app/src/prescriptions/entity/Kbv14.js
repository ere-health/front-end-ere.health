// KBV eRezept profiles 1.4 (kbv.ita.erp 1.4.x, kbv.ita.for 1.3.x)
// https://hub.kbv.de/spaces/EREZEPT/pages/141493837/KBV-eRezept-Profile+Version+1.4.0

export const ERP_PROFILE_VERSION = "1.4";
export const FOR_PROFILE_VERSION = "1.3";
// The 1.4 profiles are only accepted for prescriptions issued on or after this day.
export const ERP_1_4_VALID_FROM = "2026-07-01";

export const URL_DOSAGE_FLAG = "https://fhir.kbv.de/StructureDefinition/KBV_EX_ERP_DosageFlag";
export const URL_RENDERED_DOSAGE_INSTRUCTION = "http://hl7.org/fhir/5.0/StructureDefinition/extension-MedicationRequest.renderedDosageInstruction";
export const URL_GENERATED_DOSAGE_INSTRUCTIONS_META = "http://ig.fhir.de/igs/medication/StructureDefinition/GeneratedDosageInstructionsMeta";
export const URL_DATA_ABSENT_REASON = "http://hl7.org/fhir/StructureDefinition/data-absent-reason";
const DOSAGE_TEXT_ALGORITHM_VERSION = "1.0.1";
const DOSAGE_TEXT_LANGUAGE = "de-DE";

const DOSAGE_EXTENSION_URLS = [URL_DOSAGE_FLAG, URL_RENDERED_DOSAGE_INSTRUCTION, URL_GENERATED_DOSAGE_INSTRUCTIONS_META];

const ERP_PROFILE = /^(https:\/\/fhir\.kbv\.de\/StructureDefinition\/KBV_PR_ERP_[A-Za-z_]+)\|1\.[34]$/;
const FOR_PROFILE = /^(https:\/\/fhir\.kbv\.de\/StructureDefinition\/KBV_PR_FOR_[A-Za-z_]+)\|1\.[23]$/;

function isStructuredDosage(dosage) {
  return dosage?.timing !== undefined || dosage?.doseAndRate !== undefined;
}

/**
 * Returns the dosage text of a MedicationRequest resource. Free text dosages keep it in
 * dosageInstruction.text, structured dosages only in the renderedDosageInstruction extension.
 */
export function getDosageText(medicationRequestResource) {
  const dosage = medicationRequestResource?.dosageInstruction?.[0];
  return dosage?.text
    ?? dosage?.patientInstruction
    ?? medicationRequestResource?.extension?.find(row => row.url === URL_RENDERED_DOSAGE_INSTRUCTION)?.valueMarkdown
    ?? '';
}

/**
 * Sets a free text dosage in the structure required since KBV eRP 1.4:
 * - KBV_EX_ERP_DosageFlag is an extension of the MedicationRequest (no longer of dosageInstruction)
 * - a free text needs the renderedDosageInstruction and GeneratedDosageInstructionsMeta extensions
 * - without dosage the flag is false and no dosageInstruction must be present
 * - dosageInstruction.patientInstruction is not allowed anymore, compounding prescriptions use text as well
 */
export function setFreeTextDosage(medicationRequestResource, dosageText) {
  if (!medicationRequestResource) return;
  const text = (dosageText ?? '').trim();
  const extension = (medicationRequestResource.extension ?? []).filter(row => !DOSAGE_EXTENSION_URLS.includes(row.url));
  extension.push({ url: URL_DOSAGE_FLAG, valueBoolean: text.length > 0 });
  if (text.length > 0) {
    extension.push({ url: URL_RENDERED_DOSAGE_INSTRUCTION, valueMarkdown: text });
    extension.push({
      url: URL_GENERATED_DOSAGE_INSTRUCTIONS_META,
      extension: [
        { url: "algorithmVersion", valueString: DOSAGE_TEXT_ALGORITHM_VERSION },
        { url: "language", valueCode: DOSAGE_TEXT_LANGUAGE }
      ]
    });
    medicationRequestResource.dosageInstruction = [{ text }];
  } else {
    delete medicationRequestResource.dosageInstruction;
  }
  medicationRequestResource.extension = extension;
}

/** Ingredient of a PZN medication when it is not known, see KBV_PR_ERP_Medication_PZN|1.4 */
export function unknownIngredient() {
  return {
    itemCodeableConcept: { extension: [{ url: URL_DATA_ABSENT_REASON, valueCode: "unknown" }] },
    strength: { extension: [{ url: URL_DATA_ABSENT_REASON, valueCode: "unknown" }] }
  };
}

function isPlaceholderIngredient(ingredient) {
  return ingredient?.itemCodeableConcept?.text === "Unknown ingredient"
    && ingredient?.itemCodeableConcept?.coding?.[0]?.code === "0000";
}

/**
 * Brings a KBV 1.3/1.4 prescription bundle into the shape required by the 1.4 profiles.
 * Bundles of other versions are returned unchanged. Modifies and returns the given bundle.
 */
export function upgradeBundleToKbv14(bundle) {
  const bundleProfile = bundle?.meta?.profile?.[0];
  if (!bundleProfile || !ERP_PROFILE.test(bundleProfile) || !bundleProfile.includes("KBV_PR_ERP_Bundle")) {
    return bundle;
  }
  const resources = [bundle, ...(bundle.entry ?? []).map(entry => entry.resource).filter(Boolean)];
  // A prescription dated before the 1.4 validity period has to stay in its 1.3 shape,
  // otherwise it is rejected with "only valid from 2026-07-01".
  const authoredOn = resources.find(resource => resource.authoredOn)?.authoredOn;
  if (authoredOn && String(authoredOn).substring(0, 10) < ERP_1_4_VALID_FROM) {
    return bundle;
  }
  for (const resource of resources) {
    resource.meta = resource.meta ?? {};
    // meta.versionId is mandatory since KBV eRP 1.4 / KBV FOR 1.3
    resource.meta.versionId = resource.meta.versionId ?? "1";
    if (resource.meta.profile) {
      resource.meta.profile = resource.meta.profile.map(profile => profile
        .replace(ERP_PROFILE, "$1|" + ERP_PROFILE_VERSION)
        .replace(FOR_PROFILE, "$1|" + FOR_PROFILE_VERSION));
    }
    if (resource.resourceType === "MedicationRequest") {
      const dosages = resource.dosageInstruction ?? [];
      if (dosages.some(isStructuredDosage)) {
        // structured dosage: only make sure the flag is on the MedicationRequest
        let flag = resource.extension?.find(row => row.url === URL_DOSAGE_FLAG);
        for (const dosage of dosages) {
          flag = flag ?? dosage.extension?.find(row => row.url === URL_DOSAGE_FLAG);
          dosage.extension = dosage.extension?.filter(row => row.url !== URL_DOSAGE_FLAG);
          if (dosage.extension && dosage.extension.length === 0) delete dosage.extension;
        }
        if (flag && !resource.extension?.some(row => row.url === URL_DOSAGE_FLAG)) {
          resource.extension = [...(resource.extension ?? []), flag];
        }
      } else {
        setFreeTextDosage(resource, getDosageText(resource));
      }
      // the number of packages has a unit, a UCUM system and code are not allowed
      const quantity = resource.dispenseRequest?.quantity;
      if (quantity) {
        quantity.unit = quantity.unit ?? "Packung";
        delete quantity.system;
        delete quantity.code;
      }
    }
    if (resource.resourceType === "Patient") {
      // KBV FOR 1.3: the identifier of a statutory insured patient is of type KVZ10
      for (const coding of (resource.identifier ?? []).flatMap(identifier => identifier.type?.coding ?? [])) {
        if (coding.system === "http://fhir.de/CodeSystem/identifier-type-de-basis" && coding.code === "GKV") {
          coding.code = "KVZ10";
        }
      }
    }
    if (resource.resourceType === "Medication"
      && resource.meta.profile?.[0]?.includes("KBV_PR_ERP_Medication_PZN")) {
      const ingredients = (resource.ingredient ?? []).filter(row => !isPlaceholderIngredient(row));
      resource.ingredient = ingredients.length > 0 ? ingredients : [unknownIngredient()];
    }
  }
  return bundle;
}

/**
 * Last step before a bundle is sent to be signed: an ingredient prescription has no
 * substitution (aut idem), and the bundle is brought into the KBV 1.4 shape.
 * Modifies and returns the given bundle, so pass a copy.
 */
export function prepareBundleForSigning(bundle) {
  const entries = bundle?.entry ?? [];
  const medication = entries.find(row => row.resource?.resourceType === "Medication");
  const medicationRequest = entries.find(row => row.resource?.resourceType === "MedicationRequest");
  if (medicationRequest && medication?.resource?.meta?.profile?.[0]?.includes("KBV_PR_ERP_Medication_Ingredient")) {
    delete medicationRequest.resource.substitution;
  }
  return upgradeBundleToKbv14(bundle);
}
