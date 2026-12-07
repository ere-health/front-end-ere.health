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
 * KBV TA e16A P36-39: the date of issue has to be the date of the signature. Sets
 * MedicationRequest.authoredOn to the current date in German time if it differs.
 * Modifies and returns the given bundle.
 */
export function setIssueDateToToday(bundle, now = new Date()) {
  // the Swedish locale formats a date as YYYY-MM-DD
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(now);
  for (const entry of bundle?.entry ?? []) {
    const resource = entry.resource;
    if (resource?.resourceType === "MedicationRequest" && String(resource.authoredOn ?? "").substring(0, 10) !== today) {
      resource.authoredOn = today;
    }
  }
  return bundle;
}

const URL_ACCIDENT = "https://fhir.kbv.de/StructureDefinition/KBV_EX_FOR_Accident";
const URL_ALTERNATIVE_IK = "https://fhir.kbv.de/StructureDefinition/KBV_EX_FOR_Alternative_IK";
const URL_SER = "https://fhir.kbv.de/StructureDefinition/KBV_EX_FOR_SER";
const URL_CO_PAYMENT = "https://fhir.kbv.de/StructureDefinition/KBV_EX_FOR_StatusCoPayment";
const SYSTEM_CO_PAYMENT = "https://fhir.kbv.de/CodeSystem/KBV_CS_FOR_StatusCoPayment";
const SYSTEM_PAYOR_TYPE_DE = "http://fhir.de/CodeSystem/versicherungsart-de-basis";
const SYSTEM_PAYOR_TYPE_KBV = "https://fhir.kbv.de/CodeSystem/KBV_CS_FOR_Payor_Type_KBV";
const SYSTEM_IKNR = "http://fhir.de/sid/arge-ik/iknr";
// the payor types that are only part of the KBV code system
const PAYOR_TYPES_KBV = ["UK", "SKT"];
// payor types of the German statutory accident insurance (DGUV)
const PAYOR_TYPES_DGUV = ["BG", "UK"];
// Unfallkennzeichen: 1 Unfall, 2 Arbeitsunfall (Berufsgenossenschaft/Unfallkasse), 4 Berufskrankheit
const ACCIDENT_CODES_DGUV = ["2", "4"];

const findResourceOfType = (bundle, resourceType) =>
  (bundle?.entry ?? []).map(entry => entry.resource).find(resource => resource?.resourceType === resourceType);

/**
 * The accident data of a prescription as plain values, see KBV TA e16A Tabelle 42 ID 7, 9, 73-75, 77.
 * `day`, `company` and `alternativeIk` are undefined if the element is not present.
 */
export function getAccidentData(bundle) {
  const medicationRequest = findResourceOfType(bundle, "MedicationRequest");
  const coverage = findResourceOfType(bundle, "Coverage");
  const accident = medicationRequest?.extension?.find(row => row.url === URL_ACCIDENT);
  const part = (url) => accident?.extension?.find(row => row.url === url);
  const code = part("Unfallkennzeichen")?.valueCoding?.code;
  const payorType = coverage?.type?.coding?.[0]?.code;
  return {
    code: code === undefined ? undefined : String(code),
    day: part("Unfalltag")?.valueDate,
    company: part("Unfallbetrieb")?.valueString,
    payorType,
    alternativeIk: coverage?.payor?.[0]?.identifier?.extension?.find(row => row.url === URL_ALTERNATIVE_IK)?.valueIdentifier?.value,
    ser: medicationRequest?.extension?.find(row => row.url === URL_SER)?.valueBoolean === true,
    coPayment: medicationRequest?.extension?.find(row => row.url === URL_CO_PAYMENT)?.valueCoding?.code,
    authoredOn: medicationRequest?.authoredOn,
    isDguvAccident: ACCIDENT_CODES_DGUV.includes(String(code)),
    isDguvPayor: PAYOR_TYPES_DGUV.includes(payorType)
  };
}

/** Sets or removes (empty value) the IK of the accident insurance, Coverage.payor.identifier.extension:alternativeID */
export function setAlternativeIk(bundle, value) {
  const coverage = findResourceOfType(bundle, "Coverage");
  const identifier = coverage?.payor?.[0]?.identifier;
  if (!identifier) return;
  const extension = (identifier.extension ?? []).filter(row => row.url !== URL_ALTERNATIVE_IK);
  if (value !== undefined && value !== null) {
    extension.push({ url: URL_ALTERNATIVE_IK, valueIdentifier: { system: SYSTEM_IKNR, value: String(value).trim() } });
  }
  if (extension.length > 0) identifier.extension = extension;
  else delete identifier.extension;
}

/**
 * Keeps accident, payor and co-payment consistent, KBV TA e16A P6-02, P36-38 and Tabelle 42:
 * - an accident at work or an occupational disease (Unfallkennzeichen 2 or 4), SER and a payor
 *   of type BG or UK are free of co-payment (Zuzahlungsstatus 1)
 * - Unfalltag is only transmitted for Unfallkennzeichen 1 and 2, Unfallbetrieb only for 2
 * - the alternative IK is only transmitted for a payor of type BG or UK with Unfallkennzeichen 2 or 4
 *   (it is removed before signing only)
 * - the payor types UK and SKT belong to the KBV code system, all others to the German base code system
 * With `removeEmpty` (before signing) elements without a value are removed as well.
 * Modifies and returns the given bundle.
 */
export function applyAccidentRules(bundle, { removeEmpty = false } = {}) {
  const medicationRequest = findResourceOfType(bundle, "MedicationRequest");
  const coverage = findResourceOfType(bundle, "Coverage");
  if (!medicationRequest) return bundle;
  const data = getAccidentData(bundle);
  const isBlank = (value) => value === undefined || value === null || String(value).trim() === "";

  const accident = medicationRequest.extension?.find(row => row.url === URL_ACCIDENT);
  if (accident) {
    const allowed = (row) => {
      if (row.url === "Unfalltag") return ["1", "2"].includes(data.code) && !(removeEmpty && isBlank(row.valueDate));
      if (row.url === "Unfallbetrieb") return data.code === "2" && !(removeEmpty && isBlank(row.valueString));
      return true;
    };
    accident.extension = (accident.extension ?? []).filter(allowed);
  }

  const payorCoding = coverage?.type?.coding?.[0];
  if (payorCoding?.code) {
    payorCoding.system = PAYOR_TYPES_KBV.includes(payorCoding.code) ? SYSTEM_PAYOR_TYPE_KBV : SYSTEM_PAYOR_TYPE_DE;
  }
  // while editing the value is kept, so that the fields can be filled in any order
  if (removeEmpty && data.alternativeIk !== undefined
      && (!(data.isDguvAccident && data.isDguvPayor) || isBlank(data.alternativeIk))) {
    setAlternativeIk(bundle, undefined);
  }

  if (data.isDguvAccident || data.isDguvPayor || data.ser) {
    const coPayment = medicationRequest.extension?.find(row => row.url === URL_CO_PAYMENT);
    if (coPayment) {
      coPayment.valueCoding = { ...(coPayment.valueCoding ?? {}), system: SYSTEM_CO_PAYMENT, code: "1" };
    } else {
      medicationRequest.extension = [...(medicationRequest.extension ?? []),
        { url: URL_CO_PAYMENT, valueCoding: { system: SYSTEM_CO_PAYMENT, code: "1" } }];
    }
  }
  return bundle;
}

/**
 * Checks accident, payor and co-payment of a prescription against KBV TA e16A P36-38 and Tabelle 42.
 * @returns {{field: string, message: string}[]} the id of the input field and the message for the user
 */
export function validateAccident(bundle) {
  const data = getAccidentData(bundle);
  const errors = [];
  const isBlank = (value) => value === undefined || value === null || String(value).trim() === "";
  if (data.isDguvAccident && !data.isDguvPayor) {
    errors.push({ field: "coverage-payor-type",
      message: "Bei einem Arbeitsunfall oder einer Berufskrankheit muss der Kostenträgertyp BG oder UK sein." });
  }
  if (!data.isDguvAccident && data.isDguvPayor) {
    errors.push({ field: "coverage-payor-type",
      message: "Der Kostenträgertyp BG oder UK ist nur bei einem Arbeitsunfall oder einer Berufskrankheit zulässig." });
  }
  if (data.isDguvAccident && data.isDguvPayor && !/^[0-9]{9}$/.test(String(data.alternativeIk ?? "").trim())) {
    errors.push({ field: "coverage-alternative-iknr",
      message: "Das IK des Unfallversicherungsträgers muss mit genau 9 Ziffern angegeben werden." });
  }
  if (["1", "2"].includes(data.code)) {
    // the main window accepts dates like 2026-7-1
    const normalize = (date) => String(date ?? "").trim().substring(0, 10).split("-")
      .map((part, index) => part.padStart(index === 0 ? 4 : 2, "0")).join("-");
    const day = normalize(data.day);
    const authoredOn = data.authoredOn ? normalize(data.authoredOn) : "";
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day)) {
      errors.push({ field: "Unfalltag", message: "Bei einem Unfall muss der Unfalltag angegeben werden." });
    } else if (authoredOn !== "" && day > authoredOn) {
      errors.push({ field: "Unfalltag", message: "Der Unfalltag darf nicht nach dem Ausstellungsdatum liegen." });
    }
  }
  if (data.code === "2" && isBlank(data.company)) {
    errors.push({ field: "unfallbetrieb", message: "Bei einem Arbeitsunfall muss der Unfallbetrieb angegeben werden." });
  }
  return errors;
}

/**
 * Last step before a bundle is sent to be signed: an ingredient prescription has no
 * substitution (aut idem), accident, payor and co-payment are made consistent,
 * and the bundle is brought into the KBV 1.4 shape.
 * Modifies and returns the given bundle, so pass a copy.
 */
export function prepareBundleForSigning(bundle) {
  const entries = bundle?.entry ?? [];
  const medication = entries.find(row => row.resource?.resourceType === "Medication");
  const medicationRequest = entries.find(row => row.resource?.resourceType === "MedicationRequest");
  if (medicationRequest && medication?.resource?.meta?.profile?.[0]?.includes("KBV_PR_ERP_Medication_Ingredient")) {
    delete medicationRequest.resource.substitution;
  }
  applyAccidentRules(bundle, { removeEmpty: true });
  return upgradeBundleToKbv14(bundle);
}
