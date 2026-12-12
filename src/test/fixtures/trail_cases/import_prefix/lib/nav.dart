class AuthNavigator {
  final GoRouter router;
  AuthNavigator(this.router);
  void open() => router.go('/login');
}
class ShopNavigator {
  final GoRouter router;
  ShopNavigator(this.router);
  void open() => router.go('/cart');
}
class Door {
  void open() {}
}
extension ShopLinks on BuildContext {
  void toOffers() => GoRouter.of(this).go('/cart');
}
