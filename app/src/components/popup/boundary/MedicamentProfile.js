import { getDosageText, setFreeTextDosage, unknownIngredient } from "../../../prescriptions/entity/Kbv14.js";
// load KBV eRP v1.1.0 examples into the app issuing this command into the browser's console:
// > window.__socket.send(JSON.stringify({"type": "AllKBVExamples", "folder": "../KBV_FHIR_eRP_V1_1_0/examples"}))

// MedicationRequest.Prescription: https://simplifier.net/erezept/kbvprerpprescription
export const MedicationRequestPrescription = {
  profile: 'Prescription',
  urlProfile : 'https://fhir.kbv.de/StructureDefinition/KBV_PR_ERP_Prescription|1.4',

  getValuesFromFHIR: (medicationRequestFHIR) =>{
    return {
      dispenseQuantity:  medicationRequestFHIR?.resource?.dispenseRequest?.quantity?.value ?? 1,
      dosageInstruction: getDosageText(medicationRequestFHIR?.resource),
    }
  },

  buildEmpty: () => MedicationRequestPrescription.getValuesFromFHIR({}),

  modifyFHIR: (medicationRequestFHIR, {dosageInstruction, dispenseQuantity}, medicationType) => {
    // 1..1 dispenseRequest
    //   1..1 dispenseQuantity
    const dispenseQuantityFHIR = medicationRequestFHIR?.resource?.dispenseRequest?.quantity;
    if (dispenseQuantityFHIR) 
      dispenseQuantityFHIR.value = Number(dispenseQuantity);

    // KBV eRP 1.4: the dosage flag is an extension of the MedicationRequest and the free text
    // is accompanied by the generated dosage text extensions. This also applies to compounding
    // prescriptions (-erp-angabeKennzeichenDosierungRezepturTrue), patientInstruction is gone.
    // An unchanged dosage is left alone, so that a structured dosage of an imported
    // prescription is not turned into a free text.
    const resource = medicationRequestFHIR?.resource;
    const hasDosageFlag = resource?.extension?.some(row => row.url === MedicamentProfile.urlDosageFlag);
    if (!hasDosageFlag || (dosageInstruction ?? '').trim() !== getDosageText(resource).trim())
      setFreeTextDosage(resource, dosageInstruction);
  },
}

// PZN: https://simplifier.net/erezept/kbvprerpmedicationpzn
export const MedicamentProfilePZN = {
  profile: 'PZN',
  label:   'PZN',
  urlProfile : 'https://fhir.kbv.de/StructureDefinition/KBV_PR_ERP_Medication_PZN|1.4',

  getValuesFromFHIR: (medicationFHIR) =>{
    const values = {
      pznText:         medicationFHIR?.resource?.code?.text ?? '',
      pznCode:         medicationFHIR?.resource?.code?.coding?.[0]?.code ?? '',
      normgroesseCode: medicationFHIR?.resource?.extension
                        ?.filter(object=>object.url==MedicamentProfile.urlNormgroesse)
                        ?.[0]
                        ?.valueCode ?? '',
      dformCode:       medicationFHIR?.resource?.form?.coding?.[0]?.code ?? '',
      medCatCode:      medicationFHIR?.resource?.extension
                        ?.filter(object=>object.url==MedicamentProfile.urlMedicationCategory)
                        ?.[0]
                        ?.valueCoding
                        ?.code ?? '00',
      isVaccine:       medicationFHIR?.resource?.extension
                        ?.filter(object=>object.url==MedicamentProfile.urlVaccine)
                        ?.[0]
                        ?.valueBoolean ?? false,
    };
    Object.assign(values, Amount.getValuesFromFHIR(medicationFHIR?.resource?.amount));
    return values;
  },

  buildEmpty: () => MedicamentProfilePZN.getValuesFromFHIR({}),

  buildFHIR : ({uuid, pznText, pznCode, normgroesseCode,  dformCode, medCatCode, isVaccine,
               amountNumeratorValue, amountNumeratorUnit, amountNumUnitCode, amountDenominatorValue }) => {
    const fhir = {
      fullUrl: 'http://pvs.praxis.local/fhir/Medication/'+uuid,
      resource: {
        resourceType: 'Medication',
        id: uuid,
        meta: {profile: [MedicamentProfilePZN.urlProfile]},
        extension: [{
            "url": "https://fhir.kbv.de/StructureDefinition/KBV_EX_Base_Medication_Type",
            "valueCodeableConcept": {
              "coding": [ {
                "system": "http://snomed.info/sct",
                "version": "http://snomed.info/sct/11000274103/version/20240515",
                "code": "763158003",
                "display": "Medicinal product (product)"
              } ]
            }
          },
          // 1..1 Medication Category
          { url: MedicamentProfile.urlMedicationCategory,
            valueCoding: {
              system: 'https://fhir.kbv.de/CodeSystem/KBV_CS_ERP_Medication_Category',
              code: medCatCode ?? '00',
            }
          },
          // 1..1 Vaccine
          { url: MedicamentProfile.urlVaccine,
            valueBoolean: isVaccine
          },
          // 0..1 normgroesseCode - see below
        ],
        code: {
          coding: [{ system: 'http://fhir.de/CodeSystem/ifa/pzn', 
                     code: pznCode }],
          text: pznText
        },
        form: {
          coding: [{ system: 'https://fhir.kbv.de/CodeSystem/KBV_CS_SFHIR_KBV_DARREICHUNGSFORM',
          code: dformCode }]
        }
      }
    }
    // 0..1 resource.extension.normgroesseCode
    if (normgroesseCode) {
      fhir.resource.extension.push(
        { url: 'http://fhir.de/StructureDefinition/normgroesse',
          valueCode: normgroesseCode
        }
      );
    }    
    // 0..1 resource.amount
    if (Number(amountNumeratorValue)>0) {
      const amount = Amount.buildFHIR({amountNumeratorValue, amountNumeratorUnit, /*amountNumUnitCode*/ undefined, amountDenominatorValue});
      Object.assign(fhir.resource, {amount});
    }

    // 1..* ingredient is required by the profile but not known for PZN medication
    Object.assign(fhir.resource, {ingredient: [unknownIngredient()]});
    return fhir;    
  },

}
  
// FREETEXT: https://simplifier.net/erezept/kbvprerpmedicationfreetext
export const MedicamentProfileFreeText = {
  profile: 'FreeText',
  label:   'Freitext',
  urlProfile : 'https://fhir.kbv.de/StructureDefinition/KBV_PR_ERP_Medication_FreeText|1.4',

  getValuesFromFHIR: (medicationFHIR) =>{
    return {
      medicationText: medicationFHIR?.resource?.code?.text ?? '',
      medCatCode:     medicationFHIR?.resource?.extension
                        ?.filter(object=>object.url==MedicamentProfile.urlMedicationCategory)
                        ?.[0]
                        ?.valueCoding
                        ?.code ?? '00',
      isVaccine:      medicationFHIR?.resource?.extension
                        ?.filter(object=>object.url==MedicamentProfile.urlVaccine)
                        ?.[0]
                        ?.valueBoolean ?? false,
    }
  },

  buildEmpty: () => MedicamentProfileFreeText.getValuesFromFHIR({}), 

  buildFHIR : function ({uuid, medicationText, medCatCode, isVaccine}) {
    return {
      fullUrl: 'http://pvs.praxis.local/fhir/Medication/'+uuid,
      resource: {
        resourceType: 'Medication',
        id: uuid,
        meta: {profile: [MedicamentProfileFreeText.urlProfile]},
        // 0..1
        extension: [
          // 1..1 Medication Category
          { url: MedicamentProfile.urlMedicationCategory,
            valueCoding: {
              system: 'https://fhir.kbv.de/CodeSystem/KBV_CS_ERP_Medication_Category',
              code: medCatCode ?? '00',
            }
          },
          // 1..1 Vaccine
          { url: MedicamentProfile.urlVaccine,
            valueBoolean: isVaccine
          }
        ],
        code: {
          coding: [{ system: 'https://fhir.kbv.de/CodeSystem/KBV_CS_ERP_Medication_Type', 
                      code: 'freitext' }],
          text: medicationText
        }
      }
    }
  }, 
}

// INGREDIENT: https://simplifier.net/erezept/kbvprerpmedicationingredient
export const MedicamentProfileIngredient = {
  profile: 'Ingredient',
  label:   'Wirkstoff',
  urlProfile : 'https://fhir.kbv.de/StructureDefinition/KBV_PR_ERP_Medication_Ingredient|1.4',

  getValuesFromFHIR: (medicationFHIR) =>{
    const values = {
      normgroesseCode: medicationFHIR?.resource?.extension
                        ?.filter(object=>object.url==MedicamentProfile.urlNormgroesse)
                        ?.[0]
                        ?.valueCode ?? '',
      dformText:       medicationFHIR?.resource?.form?.text ?? '',
      medCatCode:      medicationFHIR?.resource?.extension
                        ?.filter(object=>object.url==MedicamentProfile.urlMedicationCategory)
                        ?.[0]
                        ?.valueCoding
                        ?.code ?? '00',
      isVaccine:       medicationFHIR?.resource?.extension
                        ?.filter(object=>object.url==MedicamentProfile.urlVaccine)
                        ?.[0]
                        ?.valueBoolean ?? false,
      ingredients:     medicationFHIR?.resource?.ingredient
                        ?.map(ingredientFHIR=>IngredientIngredientItem.getValuesFromFHIR(ingredientFHIR)) 
                                              ?? [IngredientIngredientItem.buildEmpty()],
    };
    Object.assign(values, Amount.getValuesFromFHIR(medicationFHIR?.resource?.amount));
    return values;
  },

  buildEmpty: () => MedicamentProfileIngredient.getValuesFromFHIR({}),

  buildFHIR : ({uuid, normgroesseCode, dformText, medCatCode, isVaccine,
                amountNumeratorValue, amountNumeratorUnit, amountNumUnitCode, amountDenominatorValue,
                ingredients}) => {
    const fhir = {
      fullUrl: 'http://pvs.praxis.local/fhir/Medication/'+uuid,
      resource: {
        resourceType: 'Medication',
        // 1..1 uuid
        id: uuid,
        // 1..1 meta
        meta: { profile: [MedicamentProfileIngredient.urlProfile] },
        // 0..* extension
        extension: [
          // 1..1 Medication Category
          { url: MedicamentProfile.urlMedicationCategory,
            valueCoding: {
              system: 'https://fhir.kbv.de/CodeSystem/KBV_CS_ERP_Medication_Category',
              code: medCatCode ?? '00',
            }
          },
          // 1..1 Vaccine
          { url: MedicamentProfile.urlVaccine,
            valueBoolean: isVaccine
          },
          // 0..1 normgroesseCode - see below
        ],
        // 1..1 code
        code: {
          coding: [{ system: 'https://fhir.kbv.de/CodeSystem/KBV_CS_ERP_Medication_Type', 
                     code: 'wirkstoff' }]
        },
        // 1..1 form
        form: { text: dformText },

        // 0..1 amount - see below

        // 1..1 ingredient
        ingredient: ingredients?.map(ingredient => IngredientIngredientItem.buildFHIR(ingredient)) 
                    ?? [],
      }
    };
    // 0..1 resource.extension.normgroesseCode
    if (normgroesseCode) {
      fhir.resource.extension.push(
        { url: 'http://fhir.de/StructureDefinition/normgroesse',
          valueCode: normgroesseCode
        }
      );
    }
    // 0..1 resource.amount
    if (Number(amountNumeratorValue)>0) {
      const amount = Amount.buildFHIR({amountNumeratorValue, amountNumeratorUnit, amountNumUnitCode, amountDenominatorValue});
      Object.assign(fhir.resource, {amount});
    }
    return fhir;
  },
}

// INGREDIENT.INGREDIENT ITEM
const IngredientIngredientItem = {
  defaultDenominatorUnit: 'Stück',

  getValuesFromFHIR : (ingredientFHIR) => {
    const values = {};
    Object.assign(values, IngredientIngredientItemCodeableConcept.getValuesFromFHIR(ingredientFHIR?.itemCodeableConcept));
    Object.assign(values, Strength.getValuesFromFHIR(ingredientFHIR?.strength));
    // the unit the strength refers to ("20 mg pro Stück") is mandatory for ingredient prescriptions
    values.strengthDenominatorUnit = values.strengthDenominatorUnit || IngredientIngredientItem.defaultDenominatorUnit;
    return values;
  },

  buildEmpty: () => IngredientIngredientItem.getValuesFromFHIR({}),

  buildFHIR : ({askCode, askText, strengthNumeratorValue, strengthNumeratorUnit, strengthDenominatorValue, strengthDenominatorUnit}) => {
    return {
      // 1..1
      itemCodeableConcept: IngredientIngredientItemCodeableConcept.buildFHIR({askCode, askText}),
      // 1..1
      strength: Strength.buildFHIR({strengthNumeratorValue, strengthNumeratorUnit, strengthDenominatorValue,
                                    strengthDenominatorUnit: strengthDenominatorUnit || IngredientIngredientItem.defaultDenominatorUnit}),
    };
  }
}

// INGREDIENT.INGREDIENT ITEM CODEABLE CONCEPT
const IngredientIngredientItemCodeableConcept = {
  getValuesFromFHIR : (itemCodeableConceptFHIR) => {
    return {
      askCode: itemCodeableConceptFHIR?.coding?.[0]?.code ?? '',
      askText: itemCodeableConceptFHIR?.text ?? '',
    };
  },

  buildEmpty: () => IngredientIngredientItemCodeableConcept.getValuesFromFHIR({}),

  buildFHIR : ({askCode, askText}) => {
    const fhir = {};
    if (askCode) {
      // 0..1 coding
      const coding = [{ system: 'http://fhir.de/CodeSystem/ask', code: askCode }];
      Object.assign(fhir, {coding});
    }
    // 1..1 text
    const text = askText;
    Object.assign(fhir, {text});
    return fhir;
  }
}
  
// COMPOUNDING: https://simplifier.net/erezept/kbvprerpmedicationcompounding
export const MedicamentProfileCompounding = {
  profile: 'Compounding',
  label:   'Rezeptur',
  urlProfile : 'https://fhir.kbv.de/StructureDefinition/KBV_PR_ERP_Medication_Compounding|1.4',

  getValuesFromFHIR: (medicationFHIR) =>{
    const values = {
      medicationText:         medicationFHIR?.resource?.code?.text ?? '',
      packagingText:          medicationFHIR?.resource?.extension
                                ?.filter(object=>object.url==MedicamentProfile.urlPackaging)
                                ?.[0]
                                ?.valueString ?? '',
      dformText:              medicationFHIR?.resource?.form?.text ?? '',
      medCatCode:             medicationFHIR?.resource?.extension
                                ?.filter(object=>object.url==MedicamentProfile.urlMedicationCategory)
                                ?.[0]
                                ?.valueCoding
                                ?.code ?? '00',
      isVaccine:              medicationFHIR?.resource?.extension
                                ?.filter(object=>object.url==MedicamentProfile.urlVaccine)
                                ?.[0]
                                ?.valueBoolean ?? false,
      ingredients:            medicationFHIR?.resource?.ingredient
                              ?.map(ingredientFHIR=>CompoundingIngredientItem.getValuesFromFHIR(ingredientFHIR)) 
                              ?? [CompoundingIngredientItem.buildEmpty()],
    };
    Object.assign(values, Amount.getValuesFromFHIR(medicationFHIR?.resource?.amount));
    return values;
  },

  buildEmpty: () => MedicamentProfileCompounding.getValuesFromFHIR({}),

  buildFHIR : ({uuid, medicationText, packagingText, dformText, medCatCode, isVaccine,
                amountNumeratorValue, amountNumeratorUnit, amountNumUnitCode, amountDenominatorValue,
                ingredients}) => {
    const fhir = {
      fullUrl: 'http://pvs.praxis.local/fhir/Medication/'+uuid,
      resource: {
        resourceType: 'Medication',
        // 1..1 uuid
        id: uuid,
        // 1..1 meta
        meta: { profile: [MedicamentProfileCompounding.urlProfile] },
        // 0..* extension
        extension: [{
            "url": "https://fhir.kbv.de/StructureDefinition/KBV_EX_Base_Medication_Type",
            "valueCodeableConcept": {
              "coding": [ {
                "system": "http://snomed.info/sct",
                "version": "http://snomed.info/sct/11000274103/version/20240515",
                "code": "1208954007",
                "display": "Extemporaneous preparation (product)"
              } ]
            }
          },
          // 1..1 Medication Category
          { url: MedicamentProfile.urlMedicationCategory,
            valueCoding: {
              system: 'https://fhir.kbv.de/CodeSystem/KBV_CS_ERP_Medication_Category',
              code: medCatCode ?? '00',
            }
          },
          // 1..1 Vaccine
          { url: MedicamentProfile.urlVaccine,
            valueBoolean: isVaccine
          },
          // 0..1 verpackung - see below
        ],
        // 1..1 code
        code: {
          // 1..1 coding
          coding: [{ system: 'https://fhir.kbv.de/CodeSystem/KBV_CS_ERP_Medication_Type', 
                      code: 'rezeptur' }],
          // 0..1 text - see below
        },
        // 1..1 form
        form: { text: dformText },
        // 1..1 amount
        amount: Amount.buildFHIR({amountNumeratorValue, amountNumeratorUnit, amountNumUnitCode, amountDenominatorValue}),
        // 1..* ingredient
        ingredient: ingredients?.filter(_=>_!==null)
                    ?.map(ingredientItem => CompoundingIngredientItem.buildFHIR(ingredientItem)) 
                    ?? [],
      }
    };
    // 0..1 resource.extension.verpackung
    if (packagingText) {
      fhir.resource.extension.push({
        url: MedicamentProfile.urlPackaging,
        valueString: packagingText
      });
    }
    // 0..1 resource.code.text
    if (medicationText) {
      const text = medicationText;
      Object.assign(fhir.resource.code, {text});
    }
    return fhir;
  },
}

// COMPOUNDING.INGREDIENT ITEM
export const CompoundingIngredientItem = {
  getValuesFromFHIR : (ingredientFHIR) => {
    const values = {};
    Object.assign(values, IngredientExtension.getValuesFromFHIR(ingredientFHIR?.extension));
    Object.assign(values, CompoundingIngredientItemCodeableConcept.getValuesFromFHIR(ingredientFHIR?.itemCodeableConcept));
    Object.assign(values, Strength.getValuesFromFHIR(ingredientFHIR?.strength));
    return values;
  },

  buildEmpty: () => CompoundingIngredientItem.getValuesFromFHIR({}),

  buildFHIR : ({pznCode, pznText, dformText, 
                strengthText, strengthNumeratorValue, 
                strengthNumeratorUnit, strengthDenominatorValue}) => {
    const fhir = {};
    if (dformText) {
      const extension = IngredientExtension.buildFHIR({dformText});
      Object.assign(fhir, {extension}); 
    }
    // 1..1
    const itemCodeableConcept = CompoundingIngredientItemCodeableConcept.buildFHIR({pznCode, pznText});
    // 1..1
    const strength = Strength.buildFHIR({strengthText, strengthNumeratorValue, strengthNumeratorUnit, strengthDenominatorValue});
    Object.assign(fhir, {itemCodeableConcept, strength});
    return fhir;
  }
}

// COMPOUNDING.INGREDIENT ITEM CODEABLE CONCEPT
const CompoundingIngredientItemCodeableConcept = {
  getValuesFromFHIR : (itemCodeableConceptFHIR) => {
    return {
      pznCode: itemCodeableConceptFHIR?.coding?.[0]?.code ?? '',
      pznText: itemCodeableConceptFHIR?.text ?? '',
    };
  },

  buildEmpty: () => CompoundingIngredientItemCodeableConcept.getValuesFromFHIR({}),

  buildFHIR : ({pznCode, pznText}) => {
    const fhir = {};
    if (pznCode) {
      // 0..1 coding
      const coding = [{ system: 'http://fhir.de/CodeSystem/ifa/pzn', code: pznCode }];
      Object.assign(fhir, {coding});
    }
    // 1..1 text
    const text = pznText;
    Object.assign(fhir, {text});
    return fhir;
  }
}

// INGREDIENT EXTENSION
const IngredientExtension = {
  getValuesFromFHIR : (ingredientFHIRextension) => {
    const dformText = ingredientFHIRextension
                     ?.filter(row=>row.url===MedicamentProfile.urlIngredientForm)?.[0]
                     ?.valueString ?? '';
    return { dformText };
  },

  buildEmpty : () => IngredientExtension.getValuesFromFHIR({}),

  buildFHIR : ({dformText}) => {
    const extension = [];
    if (dformText)
      extension.push(
        // 0..1 darreichungform
        { url: MedicamentProfile.urlIngredientForm,
          valueString: dformText,
        }
      );
    return extension;
  }
}

// AMOUNT
const Amount = {
  getValuesFromFHIR : (amountFHIR) => {
    return {
      amountNumeratorValue:   amountFHIR?.numerator?.extension[0]?.valueString ?? '',
      amountNumeratorUnit:    amountFHIR?.numerator?.unit ?? '',
      amountNumUnitCode:      amountFHIR?.numerator?.code ?? '',
      amountDenominatorValue: amountFHIR?.denominator?.value ?? 1,
    };
  },

  buildEmpty : () => Amount.getValuesFromFHIR({}),

  buildFHIR : ({amountNumeratorValue, amountNumeratorUnit, amountNumUnitCode, amountDenominatorValue}) => {
    const fhir = {
      // 1..1
      numerator:   {
        extension: [
          { url: 'https://fhir.kbv.de/StructureDefinition/KBV_EX_ERP_Medication_PackagingSize',
            valueString: amountNumeratorValue.toString()}],
                     unit:  amountNumeratorUnit },
      // 1..1
      denominator: { value: Number(amountDenominatorValue) }
    };

    // 0..1 Amount unit system and code
    //if (amountNumUnitCode)
    //  Object.assign(fhir.numerator, {
    //    system: 'http://unitsofmeasure.org',
    //    code: amountNumUnitCode,
    //  })
    return fhir;
  }
}

// STRENGTH
const Strength = {
  getValuesFromFHIR : (strengthFHIR) => {
    return {
      strengthText:             strengthFHIR?.extension?.[0]?.valueString ?? '',
      strengthNumeratorValue:   strengthFHIR?.numerator?.value ?? '',
      strengthNumeratorUnit:    strengthFHIR?.numerator?.unit ?? '',
      strengthNumUnitCode:      strengthFHIR?.numerator?.code ?? '',
      strengthDenominatorValue: strengthFHIR?.denominator?.value ?? 1,
      strengthDenominatorUnit:  strengthFHIR?.denominator?.unit ?? '',
    };
  },

  buildEmpty : () => Strength.getValuesFromFHIR({}),

  buildFHIR : ({strengthText, strengthNumeratorValue, strengthNumeratorUnit, strengthNumUnitCode, strengthDenominatorValue, strengthDenominatorUnit}) => {
    let fhir;
    if (strengthText)
      fhir = { 
        extension: [
          { url: 'https://fhir.kbv.de/StructureDefinition/KBV_EX_ERP_Medication_Ingredient_Amount',
            valueString: strengthText }]}
    else {
      fhir = {
        numerator:   { value: Number(strengthNumeratorValue), 
                       unit:  strengthNumeratorUnit },
        // the unit of the denominator is not allowed for compounding ingredients
        denominator: { value: Number(strengthDenominatorValue) }
      }
      if (strengthDenominatorUnit)
        fhir.denominator.unit = strengthDenominatorUnit;
      // 0..1 Strength unit system and code
      // if (strengthNumUnitCode)
      //  Object.assign(fhir.numerator, {
      //    system: 'http://unitsofmeasure.org',
      //    code: strengthNumUnitCode,
      //  });
    }
    return fhir;
  }
}

// MedicamentProfile
export const MedicamentProfile = {
  profiles: [
    { value: MedicamentProfilePZN.profile,         label: MedicamentProfilePZN.label},
    { value: MedicamentProfileFreeText.profile,    label: MedicamentProfileFreeText.label},
    { value: MedicamentProfileIngredient.profile,  label: MedicamentProfileIngredient.label},
    { value: MedicamentProfileCompounding.profile, label: MedicamentProfileCompounding.label},
  ],
  urlNormgroesse :       'http://fhir.de/StructureDefinition/normgroesse',
  urlPackaging:          'https://fhir.kbv.de/StructureDefinition/KBV_EX_ERP_Medication_Packaging',
  urlDosageFlag:         'https://fhir.kbv.de/StructureDefinition/KBV_EX_ERP_DosageFlag',
  urlIngredientForm:     'https://fhir.kbv.de/StructureDefinition/KBV_EX_ERP_Medication_Ingredient_Form',
  urlMedicationCategory: 'https://fhir.kbv.de/StructureDefinition/KBV_EX_ERP_Medication_Category',
  urlVaccine:            'https://fhir.kbv.de/StructureDefinition/KBV_EX_ERP_Medication_Vaccine',
  
  getType: (profile) => {
    switch (profile){
      case MedicamentProfileFreeText.profile:
          return MedicamentProfileFreeText;
      case MedicamentProfilePZN.profile:
          return MedicamentProfilePZN;
      case MedicamentProfileIngredient.profile:
          return MedicamentProfileIngredient;
      case MedicamentProfileCompounding.profile:
          return MedicamentProfileCompounding;
      default:
          return null;
    }
  },

  buildEmpty: (profile) => {
    const profileType = MedicamentProfile.getType(profile);
    return profileType?.getValuesFromFHIR({}) ?? {};
  },

  buildFHIR: (medication) => {
    const profileType = MedicamentProfile.getType(medication?.profile);
    return profileType.buildFHIR(medication) ?? {};
  },

  getProfileFromFHIR: (medicationFHIR) => {
    return medicationFHIR?.resource?.meta?.profile?.[0]?.split('|')?.[0]?.split('_')?.pop() ?? '';
  },

  getValuesFromFHIR: (medicationFHIR) =>{
    const uuid = medicationFHIR?.resource?.id;
    const profile = MedicamentProfile.getProfileFromFHIR(medicationFHIR);
    const profileType = MedicamentProfile.getType(profile);
    const values = {profile, uuid};
    Object.assign(values, profileType.getValuesFromFHIR(medicationFHIR));
    return values;
  },

  setObjectAttribute: (object,path,value) => {
    const parts = path.split(/\./);
    for (let i=0; i<parts.length; i++){
        let actualElement = parts[i];
        if (Number.isInteger(actualElement)) actualElement = Number.parseInt(actualElement);
        if (i<parts.length-1)
            object = object?.[actualElement];
        else {
            object[actualElement] = value;
        }
    }
  },
}

/**
 * Writes the values of the medication popup into a prescription bundle: the Medication is
 * rebuilt for the chosen profile, the MedicationRequest keeps everything but quantity and dosage.
 */
const findResource = (bundle, resourceType) =>
  bundle?.entry?.find(row=>row.resource?.resourceType==resourceType)?.resource;

const strengthDisplayText = (strength) => {
  const freeText = strength?.extension?.find(row=>row.url==='https://fhir.kbv.de/StructureDefinition/KBV_EX_ERP_Medication_Ingredient_Amount')?.valueString;
  if (freeText) return freeText;
  if (strength?.numerator?.value === undefined) return '';
  return `${strength.numerator.value} ${strength.numerator.unit ?? ''}`.trim();
}

/**
 * The name of a medication for the prescription overview. An ingredient prescription has
 * no name, here (and for a compounding without name) the ingredients are listed.
 */
export function getMedicationDisplayText(medicationResource) {
  if (medicationResource?.code?.text) return medicationResource.code.text;
  return (medicationResource?.ingredient ?? [])
    .map(ingredient => [ingredient.itemCodeableConcept?.text, strengthDisplayText(ingredient.strength)].filter(Boolean).join(' '))
    .filter(Boolean)
    .join(', ');
}

/** The PZN of a medication, empty for all medications that are not prescribed by PZN. */
export function getMedicationPzn(medicationResource) {
  return medicationResource?.code?.coding?.find(row=>row.system==='http://fhir.de/CodeSystem/ifa/pzn')?.code ?? '';
}

/**
 * Changes a value that is edited directly in the medication line of the prescription overview.
 * A field the medication type does not have is left alone: the name of an ingredient
 * prescription consists of its ingredients, only a PZN medication has a PZN.
 */
export function updateMedicationLine(bundle, field, value) {
  const medication = findResource(bundle, 'Medication');
  const profile = MedicamentProfile.getProfileFromFHIR({resource: medication});
  switch (field) {
    case 'medicationText':
      if (profile === MedicamentProfileIngredient.profile || !medication?.code) break;
      if (value) medication.code.text = value;
      else delete medication.code.text;
      break;
    case 'pznCode':
      if (profile === MedicamentProfilePZN.profile) medication.code.coding[0].code = value;
      break;
    case 'dosageInstruction':
      setFreeTextDosage(findResource(bundle, 'MedicationRequest'), value);
      break;
  }
  return bundle;
}

const isBlank = (value) => value === undefined || value === null || String(value).trim() === '';
const tooLong = (value, max) => String(value ?? '').trim().length > max;
const isPositiveNumber = (value) => !isBlank(value) && Number(value) > 0;

/**
 * Checks the values of the medication popup against the rules of the KBV eRP 1.4 profile
 * of the chosen medication type that go beyond a single field.
 * @returns {string[]} the messages for the user, empty if the medication can be saved
 */
export function validateMedication(values) {
  const errors = [];
  const check = (failed, message) => { if (failed) errors.push(message); };
  const hasAmount = isPositiveNumber(values.amountNumeratorValue);
  const checkAmountUnit = () => check(hasAmount && (isBlank(values.amountNumeratorUnit) || tooLong(values.amountNumeratorUnit, 12)),
      'Zur Packungsgröße muss eine Einheit mit höchstens 12 Zeichen angegeben werden');
  const checkNormgroesseOrAmount = () => check(!['N1','N2','N3'].includes(values.normgroesseCode) && !hasAmount,
      'Es muss eine Normgröße (N1, N2 oder N3) oder eine Packungsgröße angegeben werden');
  const checkForm = () => check(isBlank(values.dformText) || tooLong(values.dformText, 30),
      'Die Darreichungsform muss angegeben werden und darf höchstens 30 Zeichen lang sein');

  check(!/^[1-9][0-9]{0,5}$/.test(String(values.dispenseQuantity ?? '').trim()),
      'Die Anzahl der Packungen muss eine ganze Zahl größer als 0 sein');
  // KBV TA e16A, Tabelle 42: ID 108 Dosieranweisung 1..500, ID 111/124 Menge 1..7
  check(tooLong(values.dosageInstruction, 500), 'Die Dosieranweisung darf höchstens 500 Zeichen lang sein');
  check(tooLong(values.amountNumeratorValue, 7), 'Die Packungsgröße bzw. Gesamtmenge darf höchstens 7 Zeichen lang sein');

  switch (values.profile) {
    case MedicamentProfilePZN.profile:
      check(!/^[0-9]{8}$/.test(values.pznCode ?? ''), 'Die PZN muss aus genau 8 Ziffern bestehen');
      check(isBlank(values.pznText) || tooLong(values.pznText, 100),
          'Der Handelsname muss angegeben werden und darf höchstens 100 Zeichen lang sein');
      check(isBlank(values.dformCode), 'Die Darreichungsform muss angegeben werden');
      checkNormgroesseOrAmount();
      checkAmountUnit();
      break;
    case MedicamentProfileFreeText.profile:
      check(isBlank(values.medicationText) || tooLong(values.medicationText, 500),
          'Der Verordnungstext muss angegeben werden und darf höchstens 500 Zeichen lang sein');
      break;
    case MedicamentProfileIngredient.profile:
      checkForm();
      checkNormgroesseOrAmount();
      checkAmountUnit();
      (values.ingredients ?? []).forEach(ingredient => {
        check(isBlank(ingredient.askText) || tooLong(ingredient.askText, 80),
            'Die Wirkstoffbezeichnung muss angegeben werden und darf höchstens 80 Zeichen lang sein');
        check(!isPositiveNumber(ingredient.strengthNumeratorValue) || isBlank(ingredient.strengthNumeratorUnit) || tooLong(ingredient.strengthNumeratorUnit, 15),
            'Die Wirkstärke muss mit Zahlenwert und Maßeinheit (höchstens 15 Zeichen) angegeben werden');
        check(tooLong(ingredient.strengthDenominatorUnit, 15), 'Die Bezugseinheit der Wirkstärke darf höchstens 15 Zeichen lang sein');
        check(tooLong(ingredient.strengthNumeratorValue, 15) || tooLong(ingredient.strengthDenominatorValue, 15),
            'Die Zahlenwerte der Wirkstärke dürfen höchstens 15 Zeichen lang sein');
      });
      break;
    case MedicamentProfileCompounding.profile: {
      check(tooLong(values.medicationText, 70), 'Der Name der Rezeptur darf höchstens 70 Zeichen lang sein');
      // KBV TA e16A P36-26 / Tabelle 42 ID 106: a compounding prescription needs a dosage (Gebrauchsanweisung)
      check(isBlank(values.dosageInstruction), 'Für eine Rezeptur muss die Gebrauchsanweisung (Dosierung) angegeben werden');
      checkForm();
      check(!hasAmount || isBlank(values.amountNumeratorUnit) || tooLong(values.amountNumeratorUnit, 12),
          'Die Gesamtmenge der Rezeptur muss mit Zahlenwert und Einheit (höchstens 12 Zeichen) angegeben werden');
      const ingredients = (values.ingredients ?? []).filter(ingredient => ingredient !== null);
      check(ingredients.length === 0, 'Eine Rezeptur braucht mindestens einen Bestandteil');
      ingredients.forEach(ingredient => {
        const name = isBlank(ingredient.pznText) ? 'Bestandteil' : `Bestandteil "${ingredient.pznText}"`;
        check(isBlank(ingredient.pznText) || tooLong(ingredient.pznText, 60),
            'Der Name eines Bestandteils muss angegeben werden und darf höchstens 60 Zeichen lang sein');
        check(!isBlank(ingredient.pznCode) && !/^[0-9]{8}$/.test(ingredient.pznCode), `${name}: Die PZN muss aus genau 8 Ziffern bestehen`);
        check(tooLong(ingredient.dformText, 30), `${name}: Die Darreichungsform darf höchstens 30 Zeichen lang sein`);
        const hasStrength = isPositiveNumber(ingredient.strengthNumeratorValue) && !isBlank(ingredient.strengthNumeratorUnit)
            && !tooLong(ingredient.strengthNumeratorUnit, 12) && !tooLong(ingredient.strengthNumeratorValue, 7);
        check(isBlank(ingredient.strengthText) && !hasStrength,
            `${name}: Die Menge muss als Freitext oder mit Zahlenwert und Maßeinheit (höchstens 12 Zeichen) angegeben werden`);
      });
      break;
    }
    default:
      errors.push('Die Art der Verordnung muss gewählt werden');
  }
  return errors;
}

export function saveMedicationToBundle(bundle, popupValues) {
  const medicationEntryIndex = bundle.entry.findIndex(row=>row.resource.resourceType=='Medication');
  bundle.entry[medicationEntryIndex] = MedicamentProfile.buildFHIR(popupValues);
  const medicationRequest = bundle.entry.find(row=>row.resource.resourceType=='MedicationRequest');
  MedicationRequestPrescription.modifyFHIR(medicationRequest, popupValues);
  return bundle;
}
