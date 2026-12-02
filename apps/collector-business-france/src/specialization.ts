/**
 * The Business France specializations. The CLI offers their English names as
 * `--specialization` choices, and offers list theirs in the same shape.
 * Source: GET https://api-mon-vie-via.businessfrance.fr/api/Offers/repository/search/dataset
 */
import { z } from "zod";

export const specializationSchema = z.object({
  specializationId: z.string(),
  specializationLabel: z.string(),
  specializationLabelEn: z.string(),
  specializationParentId: z.int().nullable(),
});

export type Specialization = z.output<typeof specializationSchema>;

export const SPECIALIZATIONS: readonly Specialization[] = [
  {
    specializationId: "81",
    specializationLabel: "SANTE BEAUTE PARAMEDICAL",
    specializationLabelEn: "HEALTH BEAUTY PARAMEDICAL",
    specializationParentId: null,
  },
  {
    specializationId: "190",
    specializationLabel: "AGRI AGRO",
    specializationLabelEn: "AGRI AND AGRO INDUSTRY",
    specializationParentId: null,
  },
  {
    specializationId: "36",
    specializationLabel: "ARTS ET LITTERATURE",
    specializationLabelEn: "ART AND LITERATURE",
    specializationParentId: null,
  },
  {
    specializationId: "216",
    specializationLabel: "MARKETING - COMMUNICATION",
    specializationLabelEn: "MARKETING COMMUNICATION",
    specializationParentId: null,
  },
  {
    specializationId: "24",
    specializationLabel: "SYSTEMES ET LOGICIELS INFORMATIQUES",
    specializationLabelEn: "INFORMATION SYSTEMS",
    specializationParentId: null,
  },
  {
    specializationId: "58",
    specializationLabel: "GESTION DE LA PRODUCTION INDUSTRIELLE",
    specializationLabelEn: "INDUSTRIAL PRODUCTION MANAGEMENT",
    specializationParentId: null,
  },
  {
    specializationId: "212",
    specializationLabel: "INFORMATIQUE SCIENTIFIQUE ET INDUSTRIELLE",
    specializationLabelEn: "SCIENTIFIC AND INDUSTRIAL COMPUTING",
    specializationParentId: null,
  },
  {
    specializationId: "100",
    specializationLabel: "RESSOURCES HUMAINES",
    specializationLabelEn: "HUMAN RESSOURCES",
    specializationParentId: null,
  },
  {
    specializationId: "59",
    specializationLabel: "PRODUCTION INDUSTRIELLE",
    specializationLabelEn: "INDUSTRIAL PRODUCTION",
    specializationParentId: null,
  },
  {
    specializationId: "193",
    specializationLabel: "COMMERCE",
    specializationLabelEn: "BUSINESS",
    specializationParentId: null,
  },
  {
    specializationId: "239",
    specializationLabel: "SCIENCES ACADEMIQUES",
    specializationLabelEn: "ACADEMIC SCIENCES",
    specializationParentId: null,
  },
  {
    specializationId: "243",
    specializationLabel: "ACHATS LOGISTIQUE TRANSPORT",
    specializationLabelEn: "PURCHASING LOGISTICS TRANSPORT",
    specializationParentId: null,
  },
  {
    specializationId: "255",
    specializationLabel: "SCIENCES DE LA NATURE",
    specializationLabelEn: "NATURAL SCIENCES",
    specializationParentId: null,
  },
  {
    specializationId: "19",
    specializationLabel: "FINANCE COMPTABILITE GESTION BANQUE",
    specializationLabelEn: "FINANCE ACCOUNTING CONTROLLING BANKING",
    specializationParentId: null,
  },
  {
    specializationId: "89",
    specializationLabel: "COMMERCES SERVICES",
    specializationLabelEn: "BUSINESSES SERVICES",
    specializationParentId: null,
  },
  {
    specializationId: "214",
    specializationLabel: "DROIT - JURIDIQUE - FISCAL",
    specializationLabelEn: "LAW & TAXATION",
    specializationParentId: null,
  },
  {
    specializationId: "210",
    specializationLabel: "INFORMATION ET MEDIAS",
    specializationLabelEn: "INFORMATION MEDIA",
    specializationParentId: null,
  },
  {
    specializationId: "227",
    specializationLabel: "PUBLIC & PARAPUBLIC",
    specializationLabelEn: "PUBLIC SECTOR",
    specializationParentId: null,
  },
  {
    specializationId: "196",
    specializationLabel: "CONSTRUCTION",
    specializationLabelEn: "CONSTRUCTION",
    specializationParentId: null,
  },
];

/** The English specialization names in lower case. */
export function getSpecializationNames(): string[] {
  return SPECIALIZATIONS.map((specialization) => specialization.specializationLabelEn.toLowerCase());
}

/** The ID of the specialization named `name` (case-insensitive, surrounding spaces ignored), or null. */
export function getSpecializationIdFromName(name: string): string | null {
  const normalized = name.trim().toLowerCase();
  return (
    SPECIALIZATIONS.find((specialization) => specialization.specializationLabelEn.toLowerCase() === normalized)
      ?.specializationId ?? null
  );
}
