extension AuthLinks on BuildContext {
  void toOffers() => GoRouter.of(this).go('/login');
}
