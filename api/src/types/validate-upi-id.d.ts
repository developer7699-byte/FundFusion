declare module 'validate-upi-id' {
  function verifyUPI(upiId: string): Promise<{
    payeeAccountName?: string;
    vpa: string;
    vpaValid: boolean;
    errorMessage?: string;
  }>;
  export = verifyUPI;
}
