import { toast } from "sonner"

import { message } from "@/lib/api"

export const report = (title: string) => (error: unknown) => void toast.error(title, { description: message(error) })
