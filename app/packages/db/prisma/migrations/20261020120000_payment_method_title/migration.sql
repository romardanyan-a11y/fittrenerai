-- сохранённый способ оплаты для автопродления: как показать его в «Тарифах» (кнопка «Отвязать карту»)
ALTER TABLE "Subscription" ADD COLUMN "paymentMethodTitle" TEXT;
